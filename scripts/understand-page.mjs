#!/usr/bin/env node
// understand-page.mjs — deterministic checks for /forge:understand pages (AGENTS.md rule 12).
// Run with cwd inside the analysed repo (no git: the analysed folder). KEY=VALUE lines go to
// stdout, one per line, control characters replaced by "?"; diagnostics go to stderr.
// The page and the repo are untrusted: paths stay inside the repo, the stored commit must be
// plain hex and a real commit, fsmonitor is off and Windows never runs a git.exe from the repo.
//
// usage:
//   node scripts/understand-page.mjs check [--share] <page.html>
//     -> OK=<n refs>, or ERROR=<msg> / UNVERIFIED=<evidence> lines and exit 1.
//     Every diagram box (<g class="n ...">) and arrow (<path|line|polyline class="e">) needs a
//     <title> with evidence `path[:line[-line]] [symbol]`, path relative to the repo root: the
//     file exists, the lines are in range, the symbol occurs in the file. A box or arrow with
//     class `unverified` or `removed` is not checked. Each diagram has one label per arrow and
//     a legend. Also: no script/meta/form/base/iframe/object/embed/link anywhere in the body
//     (comments included), no {{SLOT}} left, a valid component map whose paths exist, written
//     git-style (repo-root relative, `/`, directories end in `/`). The map commit is a full sha,
//     or empty when the folder has no git or no commit. --share: no element of class `private`.
//   node scripts/understand-page.mjs prev
//     -> PAGE=<path> COMMIT=<sha> BEHIND=<n> DATE=<yyyy-mm-dd>; PAGE= when there is none.
//     The newest page in <top>/.agents/forge/understand/ that holds a map, is not tracked by
//     git (a page the repo ships is not ours) and has a plain file name. COMMIT and BEHIND stay
//     empty when the stored commit is not an ancestor of HEAD here.
//   node scripts/understand-page.mjs touched <page.html> <base-sha>
//     -> CHANGED=<n> <component> · GONE=<component> · UNMAPPED=<file>
//     Changed files since <base-sha> (committed, uncommitted and untracked, renames as delete +
//     add), matched to the page's component map.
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
const CTRL = /[\u0000-\u001f\u007f]/
const PAGE_NAME = /^[\p{L}\p{N}._-]+\.html$/u
// git-style repo-root-relative path: no absolute, drive, UNC, backslash, `.` or `..` segment.
const gitPath = p => typeof p === 'string' && p !== '' && !CTRL.test(p) && !p.includes('\\') && !/^[a-zA-Z]:/.test(p) &&
  !p.startsWith('/') && p.replace(/\/$/, '').split('/').every(s => s !== '' && s !== '.' && s !== '..')
const classes = attrs => ((attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/) || []).slice(1).find(x => x !== undefined) || '').split(/\s+/)

// The component map: <template id="forge-understand-map">HTML-escaped JSON</template>.
export function readMap(html) {
  const m = html.match(/<template id="forge-understand-map">([^<]*)<\/template>/)
  if (!m) return null
  let map
  try { map = JSON.parse(unescape(m[1])) } catch { return null }
  if (!map || typeof map !== 'object' || typeof map.commit !== 'string' || !(map.commit === '' || SHA.test(map.commit))) return null
  if (!map.components || typeof map.components !== 'object' || Array.isArray(map.components)) return null
  for (const [name, v] of Object.entries(map.components)) {
    if (CTRL.test(name) || !Array.isArray(v) || !v.every(gitPath)) return null
  }
  return map
}

// A repo-relative path that stays inside the repo, or null.
function inside(top, rel) {
  if (!gitPath(rel)) return null
  const abs = resolve(top, rel)
  if (!existsSync(abs)) return null
  const r = relative(realpathSync(top), realpathSync(abs))
  return r.startsWith('..') || isAbsolute(r) ? null : abs
}

// Evidence `path[:line[-line]] [symbol]`; a path may hold spaces.
function verify(top, evidence) {
  const ev = evidence.trim()
  let path, from, to, symbol
  const m = ev.match(/^(.+?):(\d+)(?:-(\d+))?(?:\s+(.+))?$/)
  if (m && inside(top, m[1])) [path, from, to, symbol] = [m[1], Number(m[2]), Number(m[3] || m[2]), m[4]]
  else {
    // no line: the longest prefix that is a file is the path, the rest the symbol
    const cuts = [ev.length, ...[...ev.matchAll(/\s+/g)].map(s => s.index).reverse()]
    const cut = cuts.find(i => { const a = inside(top, ev.slice(0, i)); return a && statSync(a).isFile() })
    if (cut === undefined) return false
    path = ev.slice(0, cut); symbol = ev.slice(cut).trim() || undefined
  }
  const abs = inside(top, path)
  if (!abs || !statSync(abs).isFile()) return false
  const text = readFileSync(abs, 'utf8')
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  if (from !== undefined && (from < 1 || to < from || to > lines)) return false
  return !symbol || text.includes(symbol.trim())
}

export function checkPage(cwd, file, { share = false } = {}) {
  const t = git(cwd, ['rev-parse', '--show-toplevel'], true)
  const top = t.status === 0 ? t.out : resolve(cwd)
  const html = readFileSync(file, 'utf8')
  const errors = [], unverified = []
  const raw = html.slice(Math.max(0, html.search(/<\/head>/i)))
  const bad = raw.match(/<(script|meta|form|base|iframe|object|embed|link)\b/i)
  if (bad) errors.push(`forbidden <${bad[1]}> in the page body`)
  const slot = html.match(/\{\{[A-Z]+\}\}/)
  if (slot) errors.push(`slot ${slot[0]} left`)
  // Comments are inert: evidence inside one (the template's example) is not on the page.
  const body = raw.replace(/<!--(?:>|->|[\s\S]*?--!?>)/g, '')
  if (share && /\bclass\s*=\s*["']?[^"'>]*\bprivate\b/.test(body)) errors.push('shared copy still holds class "private" content')
  const map = readMap(html)
  if (!map) errors.push('no valid forge-understand-map (commit + git-style component paths)')
  else {
    if (map.commit === '' && t.status === 0 && git(top, ['rev-parse', '--verify', '--quiet', 'HEAD'], true).status === 0)
      errors.push('map commit is empty but the repo has commits')
    for (const [name, paths] of Object.entries(map.components)) for (const ph of paths) {
      const abs = inside(top, ph.replace(/\/$/, ''))
      if (!abs || statSync(abs).isDirectory() !== ph.endsWith('/')) unverified.push(`map ${name}: ${ph}`)
    }
  }
  let refs = 0
  for (const el of body.matchAll(/<(g|path|line|polyline)\b([^>]*)>(\s*<title>([^<]*)<\/title>)?/g)) {
    const cls = classes(el[2])
    const isBox = el[1] === 'g' && cls.includes('n') && !cls.includes('key')
    const isEdge = el[1] !== 'g' && cls.includes('e')
    if (!isBox && !isEdge) continue
    if (el[4] === undefined) { errors.push(`${isBox ? 'box' : 'arrow'} without evidence <title>: ${el[0].slice(0, 80)}`); continue }
    if (cls.includes('unverified') || cls.includes('removed')) continue
    refs++
    const ev = unescape(el[4])
    if (!verify(top, ev)) unverified.push(ev)
  }
  // Every arrow says what it does (one text.el per arrow); every diagram has a legend.
  for (const svg of body.matchAll(/<svg\b[^>]*>([\s\S]*?)<\/svg>/g)) {
    const tags = [...svg[1].matchAll(/<(path|line|polyline|text|g)\b([^>]*)>/g)].map(x => [x[1], classes(x[2])])
    const arrows = tags.filter(([n, c]) => n !== 'text' && n !== 'g' && c.includes('e')).length
    const labels = tags.filter(([n, c]) => n === 'text' && c.includes('el')).length
    const boxes = tags.filter(([n, c]) => n === 'g' && c.includes('n') && !c.includes('key')).length
    const keys = tags.filter(([n, c]) => n === 'g' && c.includes('key')).length
    if (labels < arrows) errors.push(`${arrows - labels} arrow(s) without a label in a diagram`)
    if (boxes && !keys) errors.push('a diagram without a legend')
  }
  return { errors, unverified, refs }
}

export function prevPage(cwd) {
  const top = topOf(cwd)
  const rel = '.agents/forge/understand/'
  const dir = join(top, rel)
  if (!existsSync(dir)) return null
  // A linked folder that leads out of the repo is not ours. Ask git from inside the real
  // folder: that also finds pages shipped under another letter case or by a submodule.
  const real = realpathSync.native(dir)
  const out = relative(realpathSync.native(top), real)
  if (out.startsWith('..') || isAbsolute(out)) return null
  const tracked = new Set(git(real, ['ls-files', '-z', '--', '.']).out.split('\0').filter(Boolean))
  const pages = readdirSync(dir).filter(f => PAGE_NAME.test(f) && !tracked.has(f) && statSync(join(dir, f)).isFile())
    .map(f => ({ f: join(dir, f), t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  for (const { f } of pages) {
    const map = readMap(readFileSync(f, 'utf8'))
    if (!map) continue
    const date = typeof map.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(map.date) ? map.date : ''
    const known = SHA.test(map.commit) &&
      git(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${map.commit}^{commit}`], true).out === map.commit &&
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
  if (!map) fail('no valid forge-understand-map in the page')
  const z = s => s.split('\0').filter(Boolean)
  const files = [...new Set([
    ...z(git(top, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', base]).out),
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
    .filter(([, ps]) => ps.length && ps.every(ph => !inside(top, ph.replace(/\/$/, '')))).map(([name]) => name)
  return { changed, gone, unmapped }
}

// One KEY=VALUE per line, whatever the repo or page put into the value.
const say = (k, v) => console.log(`${k}=${String(v).replace(/[\u0000-\u001f\u007f]/g, '?')}`)

function main([sub, ...args]) {
  const cwd = process.cwd()
  const share = sub === 'check' && args[0] === '--share'
  if (share) args.shift()
  if (sub === 'check' && args.length === 1) {
    const { errors, unverified, refs } = checkPage(cwd, args[0], { share })
    for (const e of errors) say('ERROR', e)
    for (const u of unverified) say('UNVERIFIED', u)
    if (errors.length || unverified.length) process.exit(1)
    say('OK', refs)
  } else if (sub === 'prev' && args.length === 0) {
    const r = prevPage(cwd)
    say('PAGE', r ? r.page : '')
    if (r) { say('COMMIT', r.commit); say('BEHIND', r.behind); say('DATE', r.date) }
  } else if (sub === 'touched' && args.length === 2) {
    const { changed, gone, unmapped } = touched(cwd, args[0], args[1])
    for (const c of changed) say('CHANGED', `${c.n} ${c.name}`)
    for (const g of gone) say('GONE', g)
    for (const u of unmapped) say('UNMAPPED', u)
  } else {
    console.error('usage: understand-page.mjs {check [--share] <page.html> | prev | touched <page.html> <base-sha>}')
    process.exit(2)
  }
}

const real = f => { try { return realpathSync(f) } catch { return resolve(f) } }
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exit(1) }
}
