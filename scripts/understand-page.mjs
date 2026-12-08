#!/usr/bin/env node
// understand-page.mjs — deterministic checks for /forge:understand pages (AGENTS.md rule 12).
// Run with cwd inside the analysed repo. KEY=VALUE lines go to stdout; diagnostics to stderr.
// The page and the repo are untrusted: paths stay inside the repo, the stored commit must be
// plain hex and a real commit, fsmonitor is off and Windows never runs a git.exe from the repo.
//
// usage:
//   node scripts/understand-page.mjs check <page.html>
//     -> OK=<n refs>, or ERROR=<msg> / UNVERIFIED=<evidence> lines and exit 1.
//     Every diagram box (<g class="n ...">) and arrow (<path class="e">) needs a <title> with
//     evidence `path[:line[-line]] [symbol]`: the file exists in the repo, the line is in range,
//     the symbol occurs in the file. A box or arrow with class `unverified` or `removed` is
//     not checked. Also: no script/meta/form/base/iframe/object/embed/link in the body, no
//     {{SLOT}} left, a valid component map whose paths exist.
//   node scripts/understand-page.mjs prev
//     -> PAGE=<path> COMMIT=<sha> BEHIND=<n> DATE=<yyyy-mm-dd>; PAGE= when there is none.
//     The newest earlier page in <top>/.agents/forge/understand/ that holds a map. COMMIT and
//     BEHIND stay empty when the stored commit is not an ancestor of HEAD here.
//   node scripts/understand-page.mjs touched <page.html> <base-sha>
//     -> CHANGED=<n> <component> · GONE=<component> · UNMAPPED=<file>
//     Changed files since <base-sha> (committed, uncommitted and untracked), matched to the
//     page's component map.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.NoDefaultCurrentDirectoryInExePath = '1'

const fail = msg => { throw new Error(`understand-page: ${msg}`) }
function git(cwd, args, allowFail = false) {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 })
  if (r.status !== 0 && !allowFail) fail(`git ${args.join(' ')} failed\n${r.stderr || r.error}`)
  return { status: r.status, out: (r.stdout || '').replace(/\s+$/, '') }
}
const topOf = cwd => git(cwd, ['rev-parse', '--show-toplevel']).out
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

// The component map: <template id="forge-understand-map">HTML-escaped JSON</template>.
export function readMap(html) {
  const m = html.match(/<template id="forge-understand-map">([^<]*)<\/template>/)
  if (!m) return null
  let map
  try { map = JSON.parse(unescape(m[1])) } catch { return null }
  if (!map || typeof map !== 'object' || typeof map.commit !== 'string' || !SHA.test(map.commit)) return null
  if (!map.components || typeof map.components !== 'object' || Array.isArray(map.components)) return null
  for (const v of Object.values(map.components)) if (!Array.isArray(v) || !v.every(x => typeof x === 'string')) return null
  return map
}

// A repo-relative path that stays inside the repo, or null.
function inside(top, rel) {
  if (!rel || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.split(/[\\/]/).includes('..')) return null
  const abs = resolve(top, rel)
  if (!existsSync(abs)) return null
  const r = relative(realpathSync(top), realpathSync(abs))
  return r.startsWith('..') || isAbsolute(r) ? null : abs
}

function verify(top, evidence) {
  const m = evidence.trim().match(/^(\S+?)(?::(\d+)(?:-(\d+))?)?(?:\s+(.+))?$/)
  if (!m) return false
  const abs = inside(top, m[1])
  if (!abs || !statSync(abs).isFile()) return false
  const text = readFileSync(abs, 'utf8')
  const lines = text.split('\n').length
  if (m[2] && (Number(m[2]) < 1 || Number(m[3] || m[2]) > lines)) return false
  return !m[4] || text.includes(m[4].trim())
}

export function checkPage(cwd, file) {
  const top = topOf(cwd)
  const html = readFileSync(file, 'utf8')
  const errors = [], unverified = []
  // Comments are inert; `<!-->` and `--!>` close one too, so nothing hides behind them.
  const body = html.slice(Math.max(0, html.search(/<\/head>/i))).replace(/<!--(?:>|->|[\s\S]*?--!?>)/g, '')
  const bad = body.match(/<(script|meta|form|base|iframe|object|embed|link)\b/i)
  if (bad) errors.push(`forbidden <${bad[1]}> in the page body`)
  const slot = html.match(/\{\{[A-Z]+\}\}/)
  if (slot) errors.push(`slot ${slot[0]} left`)
  const map = readMap(html)
  if (!map) errors.push('no valid forge-understand-map (commit + components)')
  else for (const [name, paths] of Object.entries(map.components))
    for (const ph of paths) if (!inside(top, ph.replace(/\/$/, ''))) unverified.push(`map ${name}: ${ph}`)
  let refs = 0
  for (const el of body.matchAll(/<(g|path)\b([^>]*)>(\s*<title>([^<]*)<\/title>)?/g)) {
    const cls = (el[2].match(/class="([^"]*)"/) || [])[1]?.split(/\s+/) || []
    const isBox = el[1] === 'g' && cls.includes('n') && !cls.includes('key')
    const isEdge = el[1] === 'path' && cls.includes('e')
    if (!isBox && !isEdge) continue
    if (el[4] === undefined) { errors.push(`${isBox ? 'box' : 'arrow'} without evidence <title>: ${el[0].slice(0, 80)}`); continue }
    if (cls.includes('unverified') || cls.includes('removed')) continue
    refs++
    const ev = unescape(el[4])
    if (!verify(top, ev)) unverified.push(ev)
  }
  // Every arrow says what it does: one text.el label per path.e in each diagram.
  for (const svg of body.matchAll(/<svg\b[^>]*class="diagram"[^>]*>([\s\S]*?)<\/svg>/g)) {
    const arrows = (svg[1].match(/<path\b[^>]*class="e[\s"]/g) || []).length
    const labels = (svg[1].match(/<text\b[^>]*class="el[\s"]/g) || []).length
    if (labels < arrows) errors.push(`${arrows - labels} arrow(s) without a label in a diagram`)
  }
  return { errors, unverified, refs }
}

export function prevPage(cwd) {
  const top = topOf(cwd)
  const dir = join(top, '.agents', 'forge', 'understand')
  if (!existsSync(dir)) return null
  const pages = readdirSync(dir).filter(f => f.endsWith('.html'))
    .map(f => ({ f: join(dir, f), t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  for (const { f } of pages) {
    const map = readMap(readFileSync(f, 'utf8'))
    if (!map) continue
    const date = typeof map.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(map.date) ? map.date : ''
    const known = git(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${map.commit}^{commit}`], true).out === map.commit &&
      git(top, ['merge-base', '--is-ancestor', map.commit, 'HEAD'], true).status === 0
    if (!known) return { page: f, commit: '', behind: '', date }
    return { page: f, commit: map.commit, behind: Number(git(top, ['rev-list', '--count', `${map.commit}..HEAD`]).out), date }
  }
  return null
}

export function touched(cwd, file, base) {
  if (!SHA.test(base || '')) fail(`not a full commit sha: ${JSON.stringify(base)}`)
  const top = topOf(cwd)
  const map = readMap(readFileSync(file, 'utf8'))
  if (!map) fail(`no valid forge-understand-map in ${file}`)
  const z = s => s.split('\0').filter(Boolean)
  const files = [...new Set([
    ...z(git(top, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', base]).out),
    ...z(git(top, ['ls-files', '--others', '--exclude-standard', '-z']).out),
  ])].sort()
  const owns = (ph, f) => ph.endsWith('/') ? f.startsWith(ph) : f === ph
  const changed = [], unmapped = []
  const count = new Map()
  for (const f of files) {
    const hit = Object.entries(map.components).filter(([, ps]) => ps.some(ph => owns(ph, f)))
    if (!hit.length) unmapped.push(f)
    for (const [name] of hit) count.set(name, (count.get(name) || 0) + 1)
  }
  for (const [name, n] of count) changed.push({ name, n })
  const gone = Object.entries(map.components)
    .filter(([, ps]) => ps.length && ps.every(ph => !existsSync(resolve(top, ph)))).map(([name]) => name)
  return { changed, gone, unmapped }
}

function main([sub, ...args]) {
  const cwd = process.cwd()
  if (sub === 'check' && args.length === 1) {
    const { errors, unverified, refs } = checkPage(cwd, args[0])
    for (const e of errors) console.log(`ERROR=${e}`)
    for (const u of unverified) console.log(`UNVERIFIED=${u}`)
    if (errors.length || unverified.length) process.exit(1)
    console.log(`OK=${refs}`)
  } else if (sub === 'prev' && args.length === 0) {
    const r = prevPage(cwd)
    console.log(`PAGE=${r ? r.page : ''}`)
    if (r) { console.log(`COMMIT=${r.commit}`); console.log(`BEHIND=${r.behind}`); console.log(`DATE=${r.date}`) }
  } else if (sub === 'touched' && args.length === 2) {
    const { changed, gone, unmapped } = touched(cwd, args[0], args[1])
    for (const c of changed) console.log(`CHANGED=${c.n} ${c.name}`)
    for (const g of gone) console.log(`GONE=${g}`)
    for (const u of unmapped) console.log(`UNMAPPED=${u}`)
  } else {
    console.error('usage: understand-page.mjs {check <page.html> | prev | touched <page.html> <base-sha>}')
    process.exit(2)
  }
}

const real = f => { try { return realpathSync(f) } catch { return resolve(f) } }
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exit(1) }
}
