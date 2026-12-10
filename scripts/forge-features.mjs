#!/usr/bin/env node
// forge-features.mjs — feature state, derived fresh, never maintained.
//
// docs/SPEC.md lists the features (F#, risk tier, done-criteria) in version sections; commits
// and PR titles carry the ID (`feat(F3): ...`). A feature has landed while a `feat(F#)` line
// is in effect on the default branch: a reverted commit, or a commit brought in by a reverted
// merge, does not count. No status file: a file beside git drifts as soon as anyone works
// without forge. Parsing rows and log lines has one correct answer, so it is a script
// (AGENTS.md rule 12).
//
// usage: node scripts/forge-features.mjs [--migrate [F#,...] | --issues [F#,...]] [--dry-run] [product-dir]
//   (default)  one line per feature: <F#>\t<tier>\tlanded <sha>|open\t<spec section>\t<name>
//              Reads the default branch (origin's, else local main/master), never the current
//              feature branch. First line `LEGACY: ...` = an older product with no feat(F#)
//              commit yet: run --migrate before anything else.
//   --migrate  once per legacy product: one commit `feat(forge): landed before derived state`
//              with a `Forge-Feature: F1,F3` trailer on the current branch, from the [x] rows of PROGRESS.md (working tree or
//              history) and closed `forge` issues; updates the State lines of the product
//              AGENTS.md. Nothing found → prints ASK and exits 2; ask the user, then pass the IDs.
//              --dry-run prints the commit and changes nothing.
//   --issues   team mode, only on the user's explicit request: one GitHub issue (label
//              `forge`) per open feature (or per listed F#) that has none yet, matched by ID or
//              by name. --dry-run prints them as JSON.
import { readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { revertTracker } from './forge-git.mjs'

// Windows: CreateProcess would otherwise try ./git.exe of the repo being read before PATH.
process.env.NoDefaultCurrentDirectoryInExePath = '1'

const ID_LIST = /^F\d+(,F\d+)*$/

// `| F3 | Admin user list | T3 (read-only, same-tenant) | <done-criteria> |` under `### V1 — ...`
export function parseSpecFeatures(src) {
  const out = []
  let section = ''
  for (const line of src.split(/\r?\n/)) {
    const h = line.match(/^#{2,3}\s+(.+?)\s*$/)
    if (h) { section = h[1]; continue }
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
    if (cells.length < 4 || !/^F\d+$/.test(cells[0])) continue
    const [id, name, risk, criteria] = cells
    const m = risk.match(/(T[123?])(?:\s*\((.*)\))?/)
    out.push({ id, name, tier: m ? m[1] : 'T?', why: m?.[2]?.trim() ?? '', criteria, section })
  }
  return out
}

// `feat(F3): ...`, `feat(F1,F2)!: ...`, the same as a `* ` line in a squash-merge body, or a
// `Forge-Feature: F3` trailer where product conventions forbid the scope. `revert(F2): ...` and
// `Forge-Revert: F2` cancel. The latest line per ID wins: commits oldest first, lines in order.
// `Revert "revert(F3): ..."` (git revert's subject, also kept in a squash body) restores the
// feature; `Reapply "..."` counts as two Reverts. A line that undoes a `feat(...)` line never
// cancels: revertTracker already drops the reverted commit, and other feat(F#) commits of the
// same feature still stand.
// Only literal IDs count: a range or an ellipsis names IDs nobody can check.
const EVENT = /^\s*(?:[*-]\s+)?((?:(?:Revert|Reapply) ")*)(feat|revert)\(([^)]*)\)!?:/
const TRAILER = /^\s*Forge-(Feature|Revert):\s*(.+?)\s*$/i
export function landedIds(log, warn = () => {}) {
  const landed = new Map()
  for (const { sha, text } of [...log].reverse()) {
    for (const line of text.split(/\r?\n/)) {
      const e = line.match(EVENT)
      const m = e ? [e[0], e[2], e[3]] : line.match(TRAILER)
      if (!m) continue
      const flips = e ? (e[1].match(/Revert "/g) || []).length + 2 * (e[1].match(/Reapply "/g) || []).length : 0
      const ids = m[2].split(',').map(s => s.trim())
      if (e && e[2] === 'feat' && flips % 2 === 1) continue
      const feat = /^(feat|feature)$/i.test(m[1]) !== (flips % 2 === 1)
      if (!ids.some(id => /F\d/.test(id))) continue // feat(auth): an ordinary scope
      for (const id of ids) {
        if (!/^F\d+$/.test(id)) warn(`${sha}: "${id}" is not one feature ID; write every ID, comma-separated`)
        else if (feat) landed.set(id, sha)
        else landed.delete(id)
      }
    }
  }
  const pos = new Map(log.map((c, i) => [c.sha, i]))
  return new Map([...landed].sort((a, b) => pos.get(a[1]) - pos.get(b[1])))
}

export function issueFor(f) {
  return {
    title: `${f.id}: ${f.name}`,
    body: [
      `**Done when:** ${f.criteria}`,
      '',
      `Risk tier: ${f.tier}${f.why ? ` — ${f.why}` : ''}`,
    ].join('\n'),
  }
}

// Issues still to open: not landed, not listed out, and no existing issue by ID or by name
// (issues opened before 0.18 carry the name only).
export function pendingIssues(features, landed, titles, only) {
  const ids = new Set(titles.map(t => t.split(':')[0].trim()))
  const names = new Set(titles.map(t => t.trim().toLowerCase()))
  return features
    .filter(f => !landed.has(f.id) && (!only || only.includes(f.id)))
    .filter(f => !ids.has(f.id) && !names.has(f.name.toLowerCase()))
    .map(f => ({ id: f.id, ...issueFor(f) }))
}

// `- [x] F3 — Admin user list — ...` rows of a legacy PROGRESS.md.
// One `Forge-Feature:` line per chunk, each at most 100 chars (commitlint's default); the
// parser reads every line.
export function trailerLines(ids, max = 100) {
  const out = []
  for (const id of ids) {
    const last = out.length - 1
    if (last >= 0 && out[last].length + 1 + id.length <= max) out[last] += `,${id}`
    else out.push(`Forge-Feature: ${id}`)
  }
  return out.join('\n')
}

export function legacyDone(src) {
  return [...src.matchAll(/^\s*- \[[xX]\] (F\d+) /gm)].map(m => m[1])
}

function run(cmd, args, cwd, { allowFail = false, timeout, env } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout, env })
  if (r.status !== 0 && !allowFail) {
    console.error(`forge-features: ${cmd} ${args.join(' ')} failed\n${r.stderr || r.error}`)
    process.exit(1)
  }
  return r.status === 0 ? r.stdout.trim() : ''
}

// The default branch from local refs first; only without one ask the network, bounded and
// never prompting: origin's HEAD refreshed, else GitHub's default branch.
function defaultRef(dir) {
  const has = ref => run('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], dir, { allowFail: true }) !== ''
  if (has('refs/remotes/origin/HEAD')) return 'origin/HEAD'
  for (const b of ['origin/main', 'origin/master', 'main', 'master']) if (has(b)) return b
  if (run('git', ['remote'], dir, { allowFail: true }).split('\n').includes('origin')) {
    const net = { allowFail: true, timeout: 10000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=8', GH_PROMPT_DISABLED: '1', GIT_HTTP_LOW_SPEED_LIMIT: '1', GIT_HTTP_LOW_SPEED_TIME: '8' } }
    run('git', ['remote', 'set-head', 'origin', '--auto'], dir, net)
    if (has('refs/remotes/origin/HEAD')) return 'origin/HEAD'
    const name = run('gh', ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], dir, net)
    if (name && has(`origin/${name}`)) return `origin/${name}`
  }
  console.error('forge-features: no default branch found (origin/HEAD, main, master)')
  process.exit(1)
}

// Commits in effect on <ref>: not reverted, and not brought in by a merge that is reverted.
function readLog(dir, ref) {
  // %x1f / %x1e separate fields / records; bodies may hold anything else.
  const commits = run('git', ['log', '--topo-order', '--format=%H%x1f%P%x1f%B%x1e', ref], dir).split('\x1e')
    .map(r => r.replace(/^\s+/, '')).filter(Boolean)
    .map(r => { const [sha, parents, text = ''] = r.split('\x1f'); return { sha, parents: parents.split(' ').filter(Boolean), text } })
  const inEffect = revertTracker(commits.map(c => ({ sha: c.sha, body: c.text })))
  const out = new Set()
  for (const c of commits) {
    if (c.parents.length > 1 && !inEffect(c.sha)) {
      for (const s of run('git', ['rev-list', `${c.parents[0]}..${c.sha}`], dir).split('\n')) out.add(s)
    }
  }
  return commits.filter(c => inEffect(c.sha) && !out.has(c.sha)).map(c => ({ sha: c.sha.slice(0, 7), text: c.text }))
}

// Products before 0.18 kept PROGRESS.md; without a feat(F#) commit everything would read open.
function legacySources(dir, ref) {
  if (existsSync(join(dir, 'PROGRESS.md'))) return readFileSync(join(dir, 'PROGRESS.md'), 'utf8')
  const sha = run('git', ['log', '-1', '--format=%H', ref, '--', 'PROGRESS.md'], dir, { allowFail: true })
  if (!sha) return null
  return run('git', ['show', `${sha}:PROGRESS.md`], dir, { allowFail: true }) || run('git', ['show', `${sha}^:PROGRESS.md`], dir, { allowFail: true })
}

function closedIssues(dir) {
  const out = run('gh', ['issue', 'list', '--label', 'forge', '--state', 'closed', '--limit', '1000', '--json', 'title,body,stateReason'], dir, { allowFail: true })
  return (out ? JSON.parse(out) : []).filter(i => i.stateReason === 'COMPLETED')
}

// The migration commit, reachable from <rev>.
const BASELINE = 'feat(forge): landed before derived state'
const baselineOn = (dir, rev) => run('git', ['log', '-1', '--format=%h', '-F', `--grep=${BASELINE}`, rev], dir, { allowFail: true })

const OLD_STATE = /State: `PROGRESS\.md` \(feature list \+ session log\) until the first release,\s+then GitHub issues labelled `forge` \+ PRs\./
const OLD_START = /1\. Read `PROGRESS\.md` — especially "Next session should"\. After the first release:\s+`gh issue list --label forge` and the latest PR's handoff comment\./
const NEW_STATE = 'State is derived, never kept in a file: `feat(F#)` commits and\nopen PRs (`/forge:status`).'
const NEW_START = '1. If forge is installed: `/forge:status` (Codex `$forge-status`, OpenCode `/forge-status`).\n   Then read "Next session should" in the open PR\'s body.'

function migrate(dir, features, landed, ref, given, dryRun) {
  const prior = baselineOn(dir, ref) || baselineOn(dir, 'HEAD')
  if (landed.size || prior) {
    console.log(prior && !landed.size ? `forge-features: already migrated (${prior}); push or merge that commit` : 'forge-features: feat(F#) commits exist; nothing to migrate')
    return
  }
  if (spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: dir }).status !== 0) {
    console.error('forge-features: staged changes; commit or unstage them first')
    process.exit(1)
  }
  const known = new Set(features.map(f => f.id))
  let done = given
  if (!done) {
    const ids = new Set(legacyDone(legacySources(dir, ref) || ''))
    // Only an explicit F# marker counts: a name-only title may match a renamed feature.
    for (const i of closedIssues(dir)) {
      const id = i.title.match(/^(F\d+):/)?.[1] || i.body.match(/Moved from PROGRESS\.md \((F\d+)\)/)?.[1]
      if (id) ids.add(id)
    }
    done = [...ids].filter(id => known.has(id))
  }
  if (!done.length) {
    console.log('ASK: no done features found in PROGRESS.md or closed forge issues; ask the user which spec features are done, then run --migrate F1,F2')
    process.exit(2)
  }
  done.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  const trailer = trailerLines(done)
  const agents = join(dir, 'AGENTS.md')
  const src = existsSync(agents) ? readFileSync(agents, 'utf8') : null
  let next = src
  if (src !== null) {
    if (spawnSync('git', ['diff', '--quiet', '--', 'AGENTS.md'], { cwd: dir }).status !== 0) {
      console.log('NOTE: AGENTS.md has uncommitted edits; left as is, point its State lines at /forge:status by hand')
    } else {
      next = src.replace(OLD_STATE, NEW_STATE).replace(OLD_START, NEW_START)
      if (/PROGRESS\.md/.test(next)) console.log('NOTE: AGENTS.md still names PROGRESS.md; point its State lines at /forge:status by hand')
    }
  }
  if (dryRun) {
    console.log(`${BASELINE}\n\n${trailer}${next !== src ? '\n(AGENTS.md: State lines updated)' : ''}`)
    return
  }
  if (next !== src) { writeFileSync(agents, next); run('git', ['add', 'AGENTS.md'], dir) }
  const c = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', BASELINE, '-m', trailer], { cwd: dir, encoding: 'utf8' })
  if (c.status !== 0) {
    // Nothing half-done: put AGENTS.md back as it was.
    if (next !== src) { run('git', ['reset', '-q', '--', 'AGENTS.md'], dir, { allowFail: true }); writeFileSync(agents, src) }
    console.error(`forge-features: the baseline commit failed; nothing changed\n${c.stderr}`)
    process.exit(1)
  }
  console.log(`${BASELINE}\n\n${trailer}`)
}

function main(argv) {
  const listArg = flag => { const i = argv.indexOf(flag); return i >= 0 && ID_LIST.test(argv[i + 1] || '') ? argv[i + 1].split(',') : null }
  const dir = argv.find((a, i) => !a.startsWith('--') && !(ID_LIST.test(a) && argv[i - 1]?.startsWith('--'))) ?? process.cwd()
  const spec = join(dir, 'docs', 'SPEC.md')
  if (!existsSync(spec)) {
    console.error('forge-features: no docs/SPEC.md')
    process.exit(1)
  }
  const features = parseSpecFeatures(readFileSync(spec, 'utf8'))
  const ref = defaultRef(dir)
  const landed = landedIds(readLog(dir, ref), w => console.error(`forge-features: ${w}`))
  if (argv.includes('--migrate')) return migrate(dir, features, landed, ref, listArg('--migrate'), argv.includes('--dry-run'))
  if (argv.includes('--issues')) {
    const titles = run('gh', ['issue', 'list', '--label', 'forge', '--state', 'all', '--limit', '1000', '--json', 'title', '--jq', '.[].title'], dir, { allowFail: true })
    const todo = pendingIssues(features, landed, titles.split('\n').filter(Boolean), listArg('--issues'))
    if (argv.includes('--dry-run')) {
      console.log(JSON.stringify(todo, null, 2))
      return
    }
    run('gh', ['label', 'create', 'forge', '--force', '--description', 'Feature tracked by forge'], dir)
    for (const t of todo) {
      console.log(`${t.id} → ${run('gh', ['issue', 'create', '--title', t.title, '--body', t.body, '--label', 'forge'], dir)}`)
    }
    return
  }
  if (!landed.size && (legacySources(dir, ref) !== null || closedIssues(dir).length)) {
    const b = baselineOn(dir, 'HEAD')
    console.log(b ? `LEGACY: baseline ${b} is on this branch, not yet on the default branch; push or merge it`
      : 'LEGACY: PROGRESS.md product without a feat(F#) commit; run --migrate (--dry-run first) before anything else')
  }
  for (const f of features) {
    const state = landed.has(f.id) ? `landed ${landed.get(f.id)}` : 'open'
    console.log(`${f.id}\t${f.tier}\t${state}\t${f.section}\t${f.name}`)
  }
}

// realpath on both sides: a FORGE_HOME reached through a symlink or junction still runs main.
const real = f => { try { return realpathSync(f) } catch { return resolve(f) } }
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) main(process.argv.slice(2))
