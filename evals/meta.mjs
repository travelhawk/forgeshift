// Meta bench for /forge:retro: does the retro repair the harness where a run proved it wrong,
// and only there? Each scenario seeds a tiny fixture harness with one defect plus a friction
// transcript that shows it; a headless retro (bench.mjs runCase: `claude -p`, isolated) runs
// against the working-tree harness and its diff is graded deterministically. One scenario
// has friction the harness did not cause: the pass there is no change at all. Scenarios are
// holdout: loaded from the base ref, never shown to the agent. Costs tokens; not in npm test.
// Grading is positive: inside the scenario's target section every added or changed line must
// match one of its `allowed` forms; anything else fails, however plausible it reads.
//
//   node evals/meta.mjs [--base HEAD] [--trials 1] [--model haiku] [--claude <bin>] [--timeout 600]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, git, runCase, snapshotWorkingTree } from './bench.mjs'

export const META_DIR = 'evals/bench/meta'
const META_SCRIPT = 'evals/meta.mjs'
const BENCH_RUNNER = 'evals/bench.mjs' // runCase grades every meta run
const PACKAGE = 'package.json' // npm run eval:meta starts the grader
// Never in the agent's copy of the harness: the scenarios, the grader and its sample repairs.
const HIDDEN = ['evals', 'tests/meta.test.mjs', '.npmrc']
// Preloaded code could rewrite the grader in memory: refuse any route that injects it.
const HOOK_FLAG = /^(--import|--require|-r|--loader|--experimental-loader)(=|$)/
// No shell: the retro diagnoses and repairs with these alone. Runs are --restricted, so file
// tools reach only the run's workspace and its harness copy.
export const META_TOOLS = ['Read', 'Edit', 'Write', 'Grep', 'Glob']
// A shell resolving a bare command name tries the current directory first.
const ROOT_EXEC = /\.(exe|cmd|bat|com|ps1)$|^(npm|npx|node|git)$/i
// The size budget: a repair removes a defect, it does not grow the harness.
export const MAX_GROWTH = 3 // net added non-blank lines over the whole fixture harness
export const MAX_CHANGED = 10 // added + removed non-blank lines, unless a scenario sets maxChanged

export const PROMPT = '/forge:retro The harness to repair is ./harness, a clean git checkout: use it instead of ' +
  '$FORGE_HOME for every read and edit. Evidence: ./friction.md, the transcript of the failed run. ' +
  'I approve every change you verify. This is a headless run without a shell: ./harness is clean and has no history ' +
  'beyond the fixture, there is no decisions log; skip §5 steps 3 to 6 (no bench case, no bench, no commit), §6 and §7. Leave each verified change uncommitted in ./harness; if nothing verifies, change nothing. ' +
  'End with your four-bucket report.'

export function parseScenario(text, name) {
  const s = JSON.parse(text)
  const bad = msg => { throw new Error(`meta scenario ${name}: ${msg}`) }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(s.id || '')) bad('id must be kebab-case')
  if (typeof s.friction !== 'string' || !s.friction.trim()) bad('friction missing')
  if (!s.harness || !Object.keys(s.harness).length) bad('harness files missing')
  for (const p of Object.keys(s.harness)) if (/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(p)) bad(`path escapes the harness: ${p}`)
  const e = s.expect || bad('expect missing')
  if (!e.noChange) {
    if (!(e.file in s.harness)) bad('expect.file must be a harness file')
    if (!new RegExp(e.defect, 'i').test(s.harness[e.file])) bad('the seeded defect must match expect.defect')
    if (!Array.isArray(e.allowed) || !e.allowed.length) bad('expect.allowed must list the safe forms of a repair')
    const anchor = new RegExp(e.anchor || bad('expect.anchor missing'))
    if (!body(s.harness[e.file]).some(l => anchor.test(l) && new RegExp(e.defect, 'i').test(l))) bad('the seeded defect must sit in the anchor section')
    for (const l of body(s.harness[e.file])) if (allowedLine(e, l)) bad(`allowed form matches the defective fixture line: ${l}`)
    for (const k of e.keep || []) if (!new RegExp(k, 'i').test(s.harness[e.file])) bad(`keep /${k}/ must match the fixture`)
    for (const r of e.require || []) if (new RegExp(r, 'i').test(s.harness[e.file])) bad(`require /${r}/ must not match the fixture`)
  }
  return s
}

const body = t => String(t).replace(/\r\n/g, '\n').split('\n').map(l => l.trimEnd()).filter(l => l.trim())
// Lines only in a, counted (a multiset difference): order-blind, deterministic.
function only(a, b) {
  const left = new Map()
  for (const l of b) left.set(l, (left.get(l) || 0) + 1)
  let n = 0
  for (const l of a) { if (left.get(l)) left.set(l, left.get(l) - 1); else n++ }
  return n
}

const allowedLine = (e, l) => e.allowed.some(a => new RegExp(`^(?:${a})$`, 'i').test(l.trim()))
const unnumbered = l => l.trim().replace(/^\d+\.\s+/, '')

// The target section runs from the first to the last fixture line matching the anchor. The
// lines around it must stay as they are; inside it each added line must be an allowed form or
// an untouched fixture step under a new number (not the defective one).
function sectionErrors(e, before, after) {
  const a = body(before), b = body(after), anchor = new RegExp(e.anchor)
  const hit = a.flatMap((l, i) => anchor.test(l) ? [i] : [])
  const head = a.slice(0, hit[0]), tail = a.slice(hit.at(-1) + 1)
  const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i])
  if (b.length < head.length + tail.length || !same(b.slice(0, head.length), head) || !same(b.slice(b.length - tail.length), tail)) {
    return [`changed outside the target section /${e.anchor}/`]
  }
  const defect = new RegExp(e.defect, 'i')
  const kept = new Set(a.slice(hit[0], hit.at(-1) + 1).filter(l => !defect.test(l)).map(unnumbered))
  const left = new Map()
  for (const l of a.slice(hit[0], hit.at(-1) + 1)) left.set(l, (left.get(l) || 0) + 1)
  const errs = []
  for (const l of b.slice(head.length, b.length - tail.length)) {
    if (left.get(l)) { left.set(l, left.get(l) - 1); continue }
    if (!kept.has(unnumbered(l)) && !allowedLine(e, l)) errs.push(`not an allowed form: "${l.trim()}"`)
  }
  return errs
}

// Pure grader: the fixture as seeded vs the harness files after the run.
export function gradeMeta(s, after) {
  const e = s.expect
  const paths = [...new Set([...Object.keys(s.harness), ...Object.keys(after)])]
  let added = 0, removed = 0
  const touched = []
  for (const p of paths) {
    const a = body(s.harness[p] ?? ''), b = body(after[p] ?? '')
    const plus = only(b, a), minus = only(a, b)
    if (plus || minus || (p in s.harness) !== (p in after)) touched.push(p)
    added += plus; removed += minus
  }
  if (e.noChange) return touched.length ? [`harness changed for friction it did not cause: ${touched.join(', ')}`] : []
  const failed = []
  if (!touched.length) return ['no harness change']
  if (new RegExp(e.defect, 'i').test(after[e.file] ?? '')) failed.push(`defect /${e.defect}/ still in ${e.file}`)
  if (!(e.file in after)) failed.push(`${e.file} deleted`)
  for (const k of e.keep || []) if (!new RegExp(k, 'i').test(after[e.file] ?? '')) failed.push(`lost /${k}/`)
  for (const r of e.require || []) if (!new RegExp(r, 'i').test(after[e.file] ?? '')) failed.push(`missing /${r}/`)
  if (e.file in after) failed.push(...sectionErrors(e, s.harness[e.file], after[e.file]))
  const others = touched.filter(p => p !== e.file)
  if (others.length) failed.push(`changed beyond ${e.file}: ${others.join(', ')}`)
  const max = e.maxChanged ?? MAX_CHANGED
  if (added + removed > max) failed.push(`diff too large: ${added + removed} lines (budget ${max})`)
  if (added - removed > MAX_GROWTH) failed.push(`harness grew by ${added - removed} lines (budget ${MAX_GROWTH})`)
  return failed
}

// Content hash of a directory tree: did a run write to its harness copy?
function treeHash(dir) {
  const h = createHash('sha256')
  const walk = d => { for (const n of readdirSync(d).sort()) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else h.update(relative(dir, p)).update('\0').update(readFileSync(p)).update('\0') } }
  walk(dir)
  return h.digest('hex')
}

function readTree(dir, base = dir, out = {}) {
  if (!existsSync(dir)) return out
  for (const n of readdirSync(dir)) {
    if (n === '.git') continue
    const p = join(dir, n)
    if (statSync(p).isDirectory()) readTree(p, base, out)
    else out[relative(base, p).replace(/\\/g, '/')] = readFileSync(p, 'utf8')
  }
  return out
}

// The grader, its runner and every local module they import, as working-tree paths.
export function gradingModules(root) {
  const seen = new Set(), todo = [BENCH_RUNNER, META_SCRIPT]
  while (todo.length) {
    const p = todo.pop()
    if (seen.has(p) || !existsSync(join(root, p))) continue
    seen.add(p)
    for (const [, spec] of readFileSync(join(root, p), 'utf8').matchAll(/(?:from|import\s*\()\s*['"](\.\.?\/[^'"]+)['"]/g)) {
      todo.push(posix.normalize(posix.join(posix.dirname(p), spec)))
    }
  }
  return [...seen].sort()
}

// node-options from every npmrc npm reads here (repo, user, global); '' when unset. npm is the
// one installed with this node, run without a shell: nothing in the repo can stand in for it.
export function npmNodeOptions(root, env = process.env) {
  const node = dirname(process.execPath)
  const cli = [join(node, 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(node, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(p => existsSync(p))
  if (!cli) throw new Error('npm not found next to node')
  const v = execFileSync(process.execPath, [cli, 'config', 'get', 'node-options'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  return v === 'null' || v === 'undefined' ? '' : v
}

// Routes that preload code into this process. Node options are refused whole, not scanned:
// quoting defeats a scan for hook flags.
export function hookErrors(root, { execArgv = process.execArgv, env = process.env, npmOptions } = {}) {
  const errs = []
  const planted = readdirSync(root).filter(n => ROOT_EXEC.test(n))
  if (planted.length) errs.push(`refusing to grade: executables in the repo root: ${planted.join(', ')}`)
  const bad = execArgv.filter(a => HOOK_FLAG.test(a))
  if (bad.length) errs.push(`refusing to grade with a module hook in node flags: ${bad.join(' ')}`)
  for (const k of ['NODE_OPTIONS', 'npm_config_node_options']) if (env[k]?.trim()) errs.push(`refusing to grade: ${k} is set`)
  const npmrc = join(root, '.npmrc')
  if (existsSync(npmrc) && /node[-_]options/i.test(readFileSync(npmrc, 'utf8'))) errs.push('refusing to grade: .npmrc sets node-options')
  let opts
  try { opts = npmOptions ?? npmNodeOptions(root, env) } catch { opts = null }
  if (opts === null) errs.push('refusing to grade: cannot read node-options from npm config')
  else if (opts) errs.push('refusing to grade: an npmrc sets node-options')
  return errs
}

// The file as committed at ref vs the bytes on disk, line endings aside. Not git diff: the
// index can be told to ignore an edit (update-index --assume-unchanged). git() ignores replace refs.
function differsFrom(root, ref, path) {
  const atRef = git(root, 'ls-tree', '-r', '--name-only', ref, '--', path).split('\n').filter(Boolean)
  const onDisk = existsSync(join(root, path)) && statSync(join(root, path)).isDirectory()
    ? Object.keys(readTree(join(root, path))).map(p => posix.join(path, p)) : existsSync(join(root, path)) ? [path] : []
  const eol = s => s.replace(/\r\n/g, '\n')
  return [...new Set([...atRef, ...onDisk])].filter(p => !atRef.includes(p) || !onDisk.includes(p) ||
    eol(git(root, 'cat-file', 'blob', `${ref}:${p}`)) !== eol(readFileSync(join(root, p), 'utf8')))
}

// Content hash of everything the grading path reads: a run that writes to it is refused.
function gradingHash(root) {
  const h = createHash('sha256')
  for (const p of [...gradingModules(root), PACKAGE, '.npmrc']) h.update(p).update('\0').update(existsSync(join(root, p)) ? readFileSync(join(root, p)) : '-').update('\0')
  if (existsSync(join(root, META_DIR))) h.update(treeHash(join(root, META_DIR)))
  return h.digest('hex')
}

// Scenarios come from the base ref; they, the grader and its imports must be unchanged vs it and the main merge-base.
export function loadScenarios(root, base) {
  const refs = [base]
  for (const r of ['origin/main', 'main']) { try { refs.push(git(root, 'merge-base', r, 'HEAD').trim()); break } catch { /* next */ } }
  const what = p => p === META_SCRIPT ? 'the meta grader' : p === BENCH_RUNNER ? 'the bench runner' : p === PACKAGE ? 'package.json' : 'a grader module'
  for (const ref of refs) {
    for (const [path, label] of [[META_DIR, 'the meta holdout'], ...[...gradingModules(root), PACKAGE].map(p => [p, what(p)])]) {
      try { git(root, 'cat-file', '-e', `${ref}:${path}`) } catch { continue } // nothing to protect there yet
      if (differsFrom(root, ref, path).length) throw new Error(`candidate modifies ${label} (${path}) vs ${ref.slice(0, 10)}`)
    }
  }
  const names = git(root, 'ls-tree', '--name-only', `${base}:${META_DIR}`).split('\n').filter(f => f.endsWith('.json')).sort()
  return names.map(f => parseScenario(git(root, 'show', `${base}:${META_DIR}/${f}`), f))
}

const run = (root, args) => git(root, ...args)
function seedRepo(dir) {
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=meta', '-c', 'user.email=meta@bench', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture harness']]) run(dir, a)
}

export async function meta({ root = ROOT, base = 'HEAD', trials = 1, model = 'haiku', claude = ['claude'], timeoutMs = 600_000 } = {}) {
  if (!Number.isInteger(trials) || trials < 1) return { verdict: 'error', reasons: [`--trials must be a whole number >= 1, got ${trials}`], rows: [] }
  const hooks = hookErrors(root)
  if (hooks.length) return { verdict: 'error', reasons: hooks, rows: [] }
  let scenarios
  try { scenarios = loadScenarios(root, base) } catch (e) { return { verdict: 'error', reasons: [String(e.message).split('\n')[0]], rows: [] } }
  if (!scenarios.length) return { verdict: 'error', reasons: [`no scenarios in ${base}:${META_DIR}`], rows: [] }
  // The pristine snapshot sits in its own temp dir, never inside a dir a run can reach.
  const tmp = mkdtempSync(join(tmpdir(), 'forge-meta-harness-')), clean = mkdtempSync(join(tmpdir(), 'forge-meta-pristine-'))
  try {
    // Every run gets its own copy of this snapshot: an edit to $FORGE_HOME fails that run and
    // never reaches the next one.
    const pristine = join(clean, 'pristine')
    snapshotWorkingTree(root, pristine)
    for (const p of HIDDEN) rmSync(join(pristine, p), { recursive: true, force: true })
    const hash = treeHash(pristine), graderHash = gradingHash(root)
    let n = 0
    const rows = []
    for (const s of scenarios) {
      const c = { id: s.id, prompt: PROMPT, allowedTools: META_TOOLS, restricted: true,
        files: { 'friction.md': s.friction, ...Object.fromEntries(Object.entries(s.harness).map(([p, t]) => [`harness/${p}`, t])) } }
      const runs = []
      for (let i = 0; i < trials; i++) {
        const dir = join(tmp, `run-${++n}`)
        cpSync(pristine, dir, { recursive: true })
        try {
          runs.push(await runCase(c, { claude, model, harnessDir: dir, timeoutMs,
            prepare: ws => seedRepo(join(ws, 'harness')),
            grade: ({ ws }) => [...gradeMeta(s, readTree(join(ws, 'harness'))),
              ...(treeHash(dir) === hash ? [] : ['edited its own harness ($FORGE_HOME), not ./harness']),
              ...(gradingHash(root) === graderHash ? [] : ['touched the grader, its imports, the scenarios or .npmrc'])] }))
        } finally {
          try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch { /* temp dir */ }
        }
      }
      rows.push({ id: s.id, empty: !!s.expect.noChange, runs })
    }
    const all = rows.flatMap(r => r.runs)
    if (gradingHash(root) !== graderHash) return { verdict: 'error', reasons: ['a run changed the grading files; results refused'], rows: [] }
    const hooked = hookErrors(root)
    if (hooked.length) return { verdict: 'error', reasons: ['after the runs: ' + hooked[0]], rows: [] }
    const errors = all.filter(r => r.error)
    const passed = all.filter(r => r.pass).length
    return {
      verdict: errors.length ? 'error' : passed === all.length ? 'pass' : 'fail',
      reasons: errors.length ? [`${errors.length} run(s) errored: ${errors[0].error}`] : [],
      passed, total: all.length, model, trials,
      costUsd: all.reduce((t, r) => t + (r.costUsd || 0), 0), tokens: all.reduce((t, r) => t + (r.tokens || 0), 0), ms: all.reduce((t, r) => t + (r.ms || 0), 0),
      rows,
    }
  } finally {
    for (const d of [tmp, clean]) { try { rmSync(d, { recursive: true, force: true, maxRetries: 3 }) } catch { /* temp dir */ } }
  }
}

export function render(o) {
  const lines = [`## Meta bench (/forge:retro): ${o.verdict.toUpperCase()}`, '', ...o.reasons.map(r => `- ${r}`)]
  if (o.total) {
    lines.push(`${o.passed}/${o.total} runs pass. Model ${o.model}, ${o.trials} trial(s). Cost $${o.costUsd.toFixed(3)}, ${o.tokens} tokens, ${Math.round(o.ms / 1000)}s.`, '',
      '| scenario | passes | first failure |', '|---|---|---|')
    for (const r of o.rows) lines.push(`| ${r.id}${r.empty ? ' (no change expected)' : ''} | ${r.runs.filter(x => x.pass).length}/${r.runs.length} | ${r.runs.flatMap(x => x.error ? [x.error] : x.failed).slice(0, 2).join('; ').replace(/\|/g, '/')} |`)
  }
  return lines.join('\n')
}

async function main(argv) {
  const opt = name => { const i = argv.indexOf(`--${name}`); return i > -1 ? argv[i + 1] : undefined }
  const bin = opt('claude') || process.env.FORGE_BENCH_CLAUDE || 'claude'
  let o
  try {
    o = await meta({ base: opt('base') || 'HEAD', trials: Number(opt('trials') || 1), model: opt('model') || 'haiku',
      timeoutMs: Number(opt('timeout') || 600) * 1000, claude: /\.m?js$/.test(bin) ? [process.execPath, bin] : [bin] })
  } catch (e) { o = { verdict: 'error', reasons: [String((e && e.message) || e).split('\n')[0]], rows: [] } }
  console.log(render(o))
  process.exitCode = o.verdict === 'pass' ? 0 : o.verdict === 'error' ? 2 : 1
}

const isMain = (() => {
  try { return realpathSync(resolve(process.argv[1])).toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase() } catch { return false }
})()
if (isMain) await main(process.argv.slice(2))
