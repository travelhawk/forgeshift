// Live A/B bench for harness changes: runs benchmark cases with headless `claude -p`
// against the baseline harness (a git ref) and the candidate (the working tree), in
// throwaway workspaces, and decides adopt / reject / unproven. /forge:retro uses it to
// prove a proposed change before it replaces the old harness. Claude Code only.
// Costs real tokens — never part of npm test or CI. docs/EVALS.md.
//
//   node evals/bench.mjs [--base HEAD] [--trials 1] [--model haiku] [--holdout-dir <dir>]
//                        [--log "<what changed>"] [--claude <bin>] [--timeout 300]
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const DEV_DIR = 'evals/bench/dev'
export const HOLDOUT_DIR = 'evals/bench/holdout'
// The decisions log is local and outside git: rejected ideas and their numbers never land in
// the public repo. An adopted change carries its numbers in its commit message instead.
export const decisionsLog = () => process.env.FORGE_BENCH_LOG || join(homedir(), '.forge', 'bench-decisions.md')
// Cheaper counts as better only past this drop in total cost, and only over at least
// MIN_COST_TRIALS trials per arm: identical input measured -38% on a single run.
export const COST_DROP = 0.20
export const MIN_COST_TRIALS = 3

// --- cases -------------------------------------------------------------------------

const CHECK_KINDS = ['output', 'outputNot', 'file', 'run']
const CHECK_KEYS = [...CHECK_KINDS, 'match', 'missing']

// Case files are input the retro agent writes: validate shape and keep every path
// inside the workspace. Any invalid case fails the whole bench (fail closed).
export function parseCase(text, name) {
  const c = JSON.parse(text)
  const bad = msg => { throw new Error(`case ${name}: ${msg}`) }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id || '')) bad('id must be kebab-case')
  if (typeof c.prompt !== 'string' || !c.prompt.trim()) bad('prompt missing')
  if (!Array.isArray(c.checks) || !c.checks.length) bad('needs at least one check')
  for (const p of [...Object.keys(c.files || {}), ...c.checks.filter(k => k.file).map(k => k.file)]) {
    if (isAbsolute(p) || p.split(/[\\/]/).includes('..')) bad(`path escapes the workspace: ${p}`)
  }
  for (const k of c.checks) {
    if (!CHECK_KINDS.some(kind => kind in k)) bad(`unknown check ${JSON.stringify(k)}`)
    const extra = Object.keys(k).filter(key => !CHECK_KEYS.includes(key))
    if (extra.length) bad(`unknown check key ${extra.join(', ')}`)
    if (('match' in k || 'missing' in k) && !('file' in k)) bad('match and missing need a file')
    if ('run' in k && (!Array.isArray(k.run) || !k.run.length)) bad('run takes an argv array')
    for (const re of [k.output, k.outputNot, k.match]) if (re !== undefined) new RegExp(re)
  }
  if (c.allowedTools && !Array.isArray(c.allowedTools)) bad('allowedTools must be an array')
  return c
}

export function loadCases(dir, { holdout = false, skip = [] } = {}) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(f => f.endsWith('.json') && !skip.includes(f)).sort()
    .map(f => ({ ...parseCase(readFileSync(join(dir, f), 'utf8'), f), holdout }))
}

// --- checks ------------------------------------------------------------------------

export function runChecks(checks, { output, ws }) {
  const failed = []
  for (const k of checks) {
    if ('output' in k && !new RegExp(k.output, 'i').test(output)) failed.push(`output lacks /${k.output}/`)
    if ('outputNot' in k && new RegExp(k.outputNot, 'i').test(output)) failed.push(`output has /${k.outputNot}/`)
    if ('file' in k) {
      const p = join(ws, k.file)
      if (k.missing) { if (existsSync(p)) failed.push(`${k.file} exists`) }
      else if (!existsSync(p)) failed.push(`${k.file} missing`)
      else if (k.match !== undefined && !new RegExp(k.match, 'i').test(readFileSync(p, 'utf8'))) failed.push(`${k.file} lacks /${k.match}/`)
    }
    if ('run' in k) {
      try { execFileSync(k.run[0], k.run.slice(1), { cwd: ws, stdio: 'ignore', timeout: 60_000 }) }
      catch (e) {
        // Could not start (missing binary, a .cmd shim on Windows): the case is broken, not failed.
        if (typeof e.code === 'string' && e.status == null && !e.signal) throw new Error(`run check could not start: ${k.run[0]} (${e.code})`)
        failed.push(`${k.run.join(' ')} failed`)
      }
    }
  }
  return failed
}

// --- the gate --------------------------------------------------------------------

const passes = trials => trials.filter(t => t.pass).length
const runsOf = (c, arm) => arm === 'base' ? [...c.base, ...(c.reBase || [])] : [...c.cand, ...(c.reCand || [])]
const sum = (cases, arm, key) => cases.reduce((s, c) => s + runsOf(c, arm).reduce((t, r) => t + (r[key] || 0), 0), 0)

// Pure decision over per-case trial results: { id, holdout, base: [r], cand: [r],
// reBase?: [r], reCand?: [r] }, r = { pass, error?, costUsd, tokens, ms }.
// A pass-count difference counts only if the re-run shows the same direction. Scores and
// totals cover every run, re-runs included.
export function decide(cases) {
  const all = cases.flatMap(c => [...c.base, ...c.cand, ...(c.reBase || []), ...(c.reCand || [])])
  const totals = arm => ({ costUsd: sum(cases, arm, 'costUsd'), tokens: sum(cases, arm, 'tokens'), ms: sum(cases, arm, 'ms') })
  const score = (sel, arm) => `${sel.reduce((s, c) => s + passes(runsOf(c, arm)), 0)}/${sel.reduce((s, c) => s + runsOf(c, arm).length, 0)}`
  const dev = cases.filter(c => !c.holdout), hold = cases.filter(c => c.holdout)
  const out = {
    verdict: 'unproven', reasons: [],
    dev: { base: score(dev, 'base'), cand: score(dev, 'cand') },
    holdout: { base: score(hold, 'base'), cand: score(hold, 'cand'), n: hold.length },
    base: totals('base'), cand: totals('cand'),
  }
  if (!cases.length || !hold.length) return { ...out, verdict: 'error', reasons: ['needs at least one dev or holdout case and one holdout case'] }
  const errors = all.filter(r => r.error)
  if (errors.length) return { ...out, verdict: 'error', reasons: [`${errors.length} run(s) errored: ${errors[0].error}`] }

  const moved = c => {
    const d1 = Math.sign(passes(c.cand) - passes(c.base))
    if (!d1 || !c.reBase || !c.reCand) return 0
    return Math.sign(passes(c.reCand) - passes(c.reBase)) === d1 ? d1 : 0
  }
  const worse = cases.filter(c => moved(c) < 0), better = cases.filter(c => moved(c) > 0)
  const name = list => [...list.filter(c => !c.holdout).map(c => c.id), ...(list.some(c => c.holdout) ? [`${list.filter(c => c.holdout).length} holdout case(s)`] : [])].join(', ')
  if (worse.length) return { ...out, verdict: 'reject', reasons: [`regressed (reproduced on re-run): ${name(worse)}`] }
  const lost = cases.filter(c => passes(runsOf(c, 'cand')) < passes(runsOf(c, 'base')))
  if (lost.length) return { ...out, reasons: [`fewer passes on the candidate over all runs (not reproduced): ${name(lost)} — unproven`] }
  if (better.length) return { ...out, verdict: 'adopt', reasons: [`more passes (reproduced on re-run): ${name(better)}`] }
  // A dev case the baseline fails in every run is a friction still open on both sides: it
  // neither blocks a cost claim nor pads it. Every holdout run must pass.
  const counted = cases.filter(c => c.holdout || passes(runsOf(c, 'base')) > 0)
  const allPass = counted.every(c => runsOf(c, 'cand').every(t => t.pass))
  const trials = Math.min(...cases.map(c => c.cand.length))
  const cost = arm => sum(counted, arm, 'costUsd')
  if (allPass && trials >= MIN_COST_TRIALS && cost('base') > 0 && cost('cand') <= cost('base') * (1 - COST_DROP)) {
    return { ...out, verdict: 'adopt', reasons: [`same passes, cost down ${pct(cost('base'), cost('cand'))} (threshold -${COST_DROP * 100}%)`] }
  }
  return { ...out, reasons: ['no reproducible pass change and cost within noise — unproven, not better'] }
}

const pct = (b, h) => `${h > b ? '+' : ''}${Math.round((h / b - 1) * 100)}%`

// --- one headless run ----------------------------------------------------------------

// Parse `--output-format stream-json --verbose`: the init event names the loaded
// plugins (the isolation check), the result event carries text, usage and cost.
export function parseStream(stdout, harnessDir) {
  const events = stdout.split('\n').filter(l => l.trim().startsWith('{')).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const init = events.find(e => e.type === 'system' && e.subtype === 'init')
  const result = events.findLast(e => e.type === 'result')
  if (!init || !result) throw new Error('no init or result event in claude output')
  const same = (a, b) => { try { return realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase() } catch { return false } }
  const foreign = (init.plugins || []).filter(p => p.path !== 'builtin' && !same(p.path, harnessDir))
  if (foreign.length) throw new Error(`isolation broken — foreign plugin loaded: ${foreign.map(p => p.name).join(', ')}`)
  if (!(init.plugins || []).some(p => same(p.path, harnessDir))) throw new Error('harness plugin not loaded')
  if (result.is_error) throw new Error(`claude reported an error: ${String(result.result || result.subtype).slice(0, 160)}`)
  const u = result.usage || {}
  return {
    output: String(result.result || ''),
    costUsd: result.total_cost_usd || 0,
    tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
    ms: result.duration_ms || 0,
  }
}

// Kills whatever the run started. Unix: the child leads its own process group (detached),
// on exit and on timeout. Windows: taskkill /T on our own child's pid, on timeout and as soon
// as the final result event is read, while the root is still alive and its tree is intact.
// Nothing is swept by parent pid (pids are reused, so that could hit unrelated processes); a
// worker of a root that already exited survives. A leftover that blocks the temp-dir cleanup
// is ignored, never fatal.
function killTree(child) {
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
    else if (child.exitCode === null) execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
  } catch { /* nothing left to kill */ }
}

// Isolated from the user's own setup: no user/local settings (so no installed plugins),
// no MCP servers, no auto-memory, the user's global CLAUDE.md excluded. Skills in the
// user's own skill folder are not filtered by these flags (--safe-mode would drop
// --plugin-dir too). --add-dir lets skills read $FORGE_HOME (a throwaway worktree or
// copy); the agent's shell is not confined, so a case's allowedTools are reviewed like code.
// restricted (the meta bench): only the allowed tools plus Skill exist, nothing runs code, and file tools stay in the
// workspace and harnessDir; --allowedTools alone only pre-approves.
export function claudeArgs({ prompt, model, harnessDir, allowedTools, restricted }) {
  const home = homedir().replace(/\\/g, '/')
  const settings = { autoMemoryEnabled: false, claudeMdExcludes: [`${home}/.claude/CLAUDE.md`, `${home}/.claude/rules/**`, '**/CLAUDE.md'] }
  return ['-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose',
    '--plugin-dir', harnessDir, '--add-dir', harnessDir, '--setting-sources', 'project', '--settings', JSON.stringify(settings),
    '--strict-mcp-config', '--no-session-persistence', '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none', '--max-budget-usd', '1',
    ...(allowedTools && allowedTools.length ? ['--allowedTools', allowedTools.join(',')] : []),
    ...(restricted ? ['--restricted', '--tools', [...allowedTools, 'Skill'].join(','), '--disallowedTools', 'Bash,PowerShell'] : [])]
}

// prepare(ws) seeds more than files (the meta bench makes a git repo); grade({ output, ws })
// replaces the case's checks. Both run before the workspace is removed.
export async function runCase(c, { claude, model, harnessDir, timeoutMs, prepare, grade }) {
  const ws = mkdtempSync(join(tmpdir(), 'forge-bench-'))
  try {
    for (const [p, content] of Object.entries(c.files || {})) {
      mkdirSync(dirname(join(ws, p)), { recursive: true })
      writeFileSync(join(ws, p), content)
    }
    if (prepare) prepare(ws)
    const env = { ...process.env, FORGE_HOME: harnessDir }
    delete env.CLAUDE_PLUGIN_ROOT
    const stdout = await new Promise((done, fail) => {
      const child = spawn(claude[0], [...claude.slice(1), ...claudeArgs({ prompt: c.prompt, model, harnessDir, allowedTools: c.allowedTools, restricted: c.restricted })], { cwd: ws, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
      let out = '', err = ''
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
      let reaped = false
      child.stdout.on('data', d => {
        out += d
        // Windows: the result line is the run's last event; reap the tree before the root exits.
        if (process.platform === 'win32' && !reaped && /"type":"result"[^\n]*\n/.test(out)) { reaped = true; killTree(child) }
      })
      child.stderr.on('data', d => { err += d })
      const timer = setTimeout(() => { killTree(child); fail(new Error(`timed out after ${timeoutMs / 1000}s`)) }, timeoutMs)
      child.on('error', e => { clearTimeout(timer); fail(e) })
      // On exit, not close: a leftover holding the pipes would delay close until it dies.
      if (process.platform !== 'win32') child.on('exit', () => killTree(child))
      child.on('close', code => {
        clearTimeout(timer)
        if (code !== 0 && !out.includes('"type":"result"')) fail(new Error(`claude exited ${code}: ${err.slice(0, 200)}`))
        else done(out)
      })
    })
    const run = parseStream(stdout, harnessDir)
    const failed = grade ? grade({ output: run.output, ws }) : runChecks(c.checks, { output: run.output, ws })
    return { pass: !failed.length, failed, costUsd: run.costUsd, tokens: run.tokens, ms: run.ms }
  } catch (e) {
    return { pass: false, error: String(e.message || e).slice(0, 300), costUsd: 0, tokens: 0, ms: 0 }
  } finally {
    try { rmSync(ws, { recursive: true, force: true, maxRetries: 3 }) } catch { /* temp dir; never fails a run */ }
  }
}

// --- harness snapshots and self-grading guards --------------------------------------

const BENCH_SCRIPT = 'evals/bench.mjs'
// Replace refs could make a ref show content it does not have: ignored for every call.
export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' } })
const lines = s => s.split('\n').map(l => l.trim()).filter(Boolean)
// Committed and uncommitted edits since ref, plus untracked files.
export const changedSince = (root, ref, ...paths) => [...lines(git(root, 'diff', '--name-only', ref, '--', ...paths)),
  ...lines(git(root, 'ls-files', '--others', '--exclude-standard', '--', ...paths))]
const hasFile = (root, ref, path) => { try { git(root, 'cat-file', '-e', `${ref}:${path}`); return true } catch { return false } }

// Holdout edits committed on a branch are invisible against --base HEAD, so they are also
// checked against the merge-base with main. A ref without the bench has nothing to protect
// yet (the PR that introduces it).
function anchorRefs(root, base) {
  const refs = [base]
  for (const r of ['origin/main', 'main']) {
    try { refs.push(git(root, 'merge-base', r, 'HEAD').trim()); break } catch { /* next */ }
  }
  return refs.filter(ref => hasFile(root, ref, BENCH_SCRIPT))
}

// The candidate may add dev cases but never grade itself: no edits to the holdout, to
// existing dev cases or to the bench script, and it must change something it can be graded on.
export function guardErrors(root, base) {
  const errs = []
  for (const ref of anchorRefs(root, base)) {
    if (changedSince(root, ref, HOLDOUT_DIR).length) errs.push(`candidate modifies the holdout (${HOLDOUT_DIR}) vs ${ref.slice(0, 10)}`)
    if (changedSince(root, ref, BENCH_SCRIPT).length) errs.push(`candidate modifies ${BENCH_SCRIPT} vs ${ref.slice(0, 10)} — review bench changes by hand, never bench them`)
  }
  for (const ref of new Set([base, ...anchorRefs(root, base)])) { // only additions allowed
    const devEdits = lines(git(root, 'diff', '--name-status', ref, '--', DEV_DIR)).filter(l => !l.startsWith('A'))
    if (devEdits.length) errs.push(`candidate modifies an existing dev case vs ${ref.slice(0, 10)}: ${devEdits.join(', ')}`)
  }
  if (!changedSince(root, base, '.', ':(exclude)evals').length) errs.push(`no harness change outside evals/ vs ${base} — nothing to bench`)
  return [...new Set(errs)]
}

// Copy of the working tree (tracked + untracked, minus ignored): freezes the
// candidate for the run and keeps the benched agent out of the real repo.
export function snapshotWorkingTree(root, dest) {
  const files = git(root, 'ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean)
  for (const f of files) {
    if (!existsSync(join(root, f))) continue // deleted but still in the index
    mkdirSync(dirname(join(dest, f)), { recursive: true })
    cpSync(join(root, f), join(dest, f))
  }
}

// Existing dev cases and the holdout come from the baseline; only new dev cases from the candidate.
function loadAllCases(root, baseDir, holdoutDir) {
  const baseFiles = existsSync(join(baseDir, DEV_DIR)) ? readdirSync(join(baseDir, DEV_DIR)) : []
  const added = loadCases(join(root, DEV_DIR), { skip: baseFiles })
  return [...loadCases(join(baseDir, DEV_DIR)), ...added,
    ...loadCases(join(baseDir, HOLDOUT_DIR), { holdout: true }),
    ...(holdoutDir ? loadCases(holdoutDir, { holdout: true }) : [])]
}

export async function bench({ root = ROOT, base = 'HEAD', trials = 1, model = 'haiku', holdoutDir, claude = ['claude'], timeoutMs = 300_000, log } = {}) {
  if (!Number.isInteger(trials) || trials < 1) return { verdict: 'error', reasons: [`--trials must be a whole number >= 1, got ${trials}`] }
  const guard = guardErrors(root, base)
  if (guard.length) return { verdict: 'error', reasons: guard }
  if (holdoutDir) {
    const rel = relative(resolve(root), resolve(holdoutDir))
    if (!rel.startsWith('..') && !isAbsolute(rel)) return { verdict: 'error', reasons: ['--holdout-dir must live outside the repo'] }
  }
  const tmp = mkdtempSync(join(tmpdir(), 'forge-bench-harness-'))
  const baseDir = join(tmp, 'base'), candDir = join(tmp, 'cand')
  git(root, 'worktree', 'add', '--detach', baseDir, base)
  try {
    snapshotWorkingTree(root, candDir)
    let cases
    try { cases = loadAllCases(root, baseDir, holdoutDir) } catch (e) { return { verdict: 'error', reasons: [String(e.message)] } }
    // The benched agents can read their harness dir: the cases must not be in it.
    for (const dir of [baseDir, candDir]) rmSync(join(dir, 'evals', 'bench'), { recursive: true, force: true })
    const opts = dir => ({ claude, model, harnessDir: dir, timeoutMs })
    const rows = []
    for (const c of cases) {
      const row = { id: c.id, holdout: c.holdout, base: [], cand: [] }
      for (let i = 0; i < trials; i++) {
        row.base.push(await runCase(c, opts(baseDir)))
        row.cand.push(await runCase(c, opts(candDir)))
      }
      if (passes(row.base) !== passes(row.cand) && ![...row.base, ...row.cand].some(r => r.error)) {
        row.reBase = [], row.reCand = []
        for (let i = 0; i < trials; i++) {
          row.reBase.push(await runCase(c, opts(baseDir)))
          row.reCand.push(await runCase(c, opts(candDir)))
        }
      }
      rows.push(row)
    }
    const outcome = { ...decide(rows), trials, model, runs: rows.reduce((s, r) => s + r.base.length + r.cand.length + (r.reBase || []).length + (r.reCand || []).length, 0) }
    outcome.rows = rows.filter(r => !r.holdout).map(r => ({ id: r.id, base: `${passes(r.base)}/${r.base.length}`, cand: `${passes(r.cand)}/${r.cand.length}`, rerun: r.reBase ? `${passes(r.reBase)}/${passes(r.reCand)}` : '', failed: [...r.base, ...r.cand].flatMap(x => x.error ? [x.error] : x.failed).slice(0, 2).join('; ') }))
    if (log) logDecision(log, outcome)
    return outcome
  } finally {
    try { git(root, 'worktree', 'remove', '--force', baseDir) } catch { /* removed below */ }
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) } catch { /* temp dir; never fails the bench */ }
    try { git(root, 'worktree', 'prune') } catch { /* best effort */ }
  }
}

// --- decisions log -----------------------------------------------------------------

const money = n => `$${n.toFixed(3)}`

export function logDecision(title, o) {
  const file = decisionsLog()
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '# Harness bench decisions\n\nWritten by `evals/bench.mjs --log`; local, never committed. Read by `/forge:retro` before it proposes: a rejected or unproven change is not proposed again without new evidence.\n\n| Date | Change | Verdict | Dev passes | Holdout passes | Cost | Model x trials | Reason |\n|---|---|---|---|---|---|---|---|\n')
  }
  const cell = s => String(s).replace(/\|/g, '/').replace(/\s+/g, ' ')
  const cost = o.base ? `${money(o.base.costUsd)} -> ${money(o.cand.costUsd)}` : '-'
  appendFileSync(file, `| ${new Date().toISOString().slice(0, 10)} | ${cell(title)} | ${o.verdict} | ${o.dev ? `${o.dev.base} -> ${o.dev.cand}` : '-'} | ${o.holdout ? `${o.holdout.base} -> ${o.holdout.cand}` : '-'} | ${cost} | ${o.model || '-'} x ${o.trials || '-'} | ${cell(o.reasons.join('; '))} |\n`)
}

// --- CLI -------------------------------------------------------------------------------

export function render(o) {
  const lines = [`## Bench: ${o.verdict.toUpperCase()}`, '', ...o.reasons.map(r => `- ${r}`), '']
  if (!o.dev) return lines.join('\n')
  lines.push(`Model ${o.model}, ${o.trials} trial(s) per arm, ${o.runs} headless runs. Only the holdout aggregate is shown.`, '',
    '| | baseline | candidate |', '|---|---|---|',
    `| dev passes | ${o.dev.base} | ${o.dev.cand} |`,
    `| holdout passes (${o.holdout.n} cases) | ${o.holdout.base} | ${o.holdout.cand} |`,
    `| cost | ${money(o.base.costUsd)} | ${money(o.cand.costUsd)} |`,
    `| tokens | ${o.base.tokens} | ${o.cand.tokens} |`,
    `| duration | ${Math.round(o.base.ms / 1000)}s | ${Math.round(o.cand.ms / 1000)}s |`, '')
  if (o.rows.length) {
    lines.push('| dev case | baseline | candidate | re-run base/cand | first failure |', '|---|---|---|---|---|')
    for (const r of o.rows) lines.push(`| ${r.id} | ${r.base} | ${r.cand} | ${r.rerun} | ${r.failed} |`)
  }
  return lines.join('\n')
}

async function main(argv) {
  const opt = name => { const i = argv.indexOf(`--${name}`); return i > -1 ? argv[i + 1] : undefined }
  const bin = opt('claude') || process.env.FORGE_BENCH_CLAUDE || 'claude'
  let o
  try {
    o = await bench({
      base: opt('base') || 'HEAD', trials: Number(opt('trials') || 1), model: opt('model') || 'haiku',
      holdoutDir: opt('holdout-dir') || process.env.FORGE_BENCH_HOLDOUT, log: opt('log'),
      timeoutMs: Number(opt('timeout') || 300) * 1000,
      claude: /\.m?js$/.test(bin) ? [process.execPath, bin] : [bin],
    })
  } catch (e) { // git or filesystem failure: no verdict, fail closed
    o = { verdict: 'error', reasons: [String((e && e.message) || e).split('\n')[0]] }
  }
  console.log(render(o))
  process.exitCode = o.verdict === 'adopt' ? 0 : o.verdict === 'error' ? 2 : 1
}

const isMain = (() => {
  try { return realpathSync(resolve(process.argv[1])).toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase() } catch { return false }
})()
if (isMain) await main(process.argv.slice(2))
