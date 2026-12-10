#!/usr/bin/env node
// forge-features.mjs — feature state, derived fresh, never maintained.
//
// docs/SPEC.md lists the features (F#, risk tier, done-criteria); commits and PR titles carry
// the ID (`feat(F3): ...`). A feature has landed once a `feat(F#)` line is on the default
// branch. No status file: a file beside git drifts as soon as anyone works without forge.
// Parsing rows and log lines has one correct answer, so it is a script (AGENTS.md rule 12).
//
// usage: node scripts/forge-features.mjs [--issues [F#,...] [--dry-run]] [product-dir]
//   (default)  one line per feature: <F#>\t<tier>\tlanded <sha>|open\t<name>
//              Reads origin/HEAD when it exists, else HEAD.
//   --issues   team mode, only on the user's explicit request: one GitHub issue (label
//              `forge`) per open feature (or per listed F#) that has none yet.
//              --dry-run prints them as JSON.
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Windows: CreateProcess would otherwise try ./git.exe of the repo being read before PATH.
process.env.NoDefaultCurrentDirectoryInExePath = '1'

// `| F3 | Admin user list | T3 (read-only, same-tenant) | <done-criteria> |`
export function parseSpecFeatures(src) {
  const out = []
  for (const line of src.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
    if (cells.length < 4 || !/^F\d+$/.test(cells[0])) continue
    const [id, name, risk, criteria] = cells
    const m = risk.match(/(T[123?])(?:\s*\((.*)\))?/)
    out.push({ id, name, tier: m ? m[1] : 'T?', why: m?.[2]?.trim() ?? '', criteria })
  }
  return out
}

// `feat(F3): ...`, `feat(F1,F2)!: ...`, or the same as a `* ` line in a squash-merge body.
const FEAT = /^\s*(?:[*-]\s+)?feat\(([^)]*)\)!?:/
export function landedIds(log) {
  const landed = new Map()
  for (const { sha, text } of log) {
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(FEAT)
      if (!m) continue
      for (const id of m[1].split(',').map(s => s.trim())) {
        if (/^F\d+$/.test(id) && !landed.has(id)) landed.set(id, sha)
      }
    }
  }
  return landed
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

function run(cmd, args, cwd, { allowFail = false } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 })
  if (r.status !== 0 && !allowFail) {
    console.error(`forge-features: ${cmd} ${args.join(' ')} failed\n${r.stderr || r.error}`)
    process.exit(1)
  }
  return r.status === 0 ? r.stdout.trim() : ''
}

function readLog(dir) {
  const ref = run('git', ['rev-parse', '--verify', '--quiet', 'origin/HEAD'], dir, { allowFail: true }) ? 'origin/HEAD' : 'HEAD'
  // %x1f / %x1e separate fields / records; bodies may hold anything else.
  return run('git', ['log', '--format=%h%x1f%s%n%b%x1e', ref], dir).split('\x1e')
    .map(r => r.replace(/^\s+/, '')).filter(Boolean)
    .map(r => { const [sha, text = ''] = r.split('\x1f'); return { sha, text } })
}

function main(argv) {
  const only = argv.find(a => /^F\d+(,F\d+)*$/.test(a))?.split(',')
  const dir = argv.find(a => !a.startsWith('--') && !/^F\d+(,F\d+)*$/.test(a)) ?? process.cwd()
  const spec = join(dir, 'docs', 'SPEC.md')
  if (!existsSync(spec)) {
    console.error('forge-features: no docs/SPEC.md')
    process.exit(1)
  }
  const features = parseSpecFeatures(readFileSync(spec, 'utf8'))
  const landed = landedIds(readLog(dir))
  if (!argv.includes('--issues')) {
    for (const f of features) {
      const state = landed.has(f.id) ? `landed ${landed.get(f.id)}` : 'open'
      console.log(`${f.id}\t${f.tier}\t${state}\t${f.name}`)
    }
    return
  }
  const open = features.filter(f => !landed.has(f.id) && (!only || only.includes(f.id)))
  const existing = run('gh', ['issue', 'list', '--label', 'forge', '--state', 'all', '--limit', '1000', '--json', 'title', '--jq', '.[].title'], dir, { allowFail: true })
  const known = new Set(existing.split('\n').map(t => t.split(':')[0]))
  const todo = open.filter(f => !known.has(f.id)).map(f => ({ id: f.id, ...issueFor(f) }))
  if (argv.includes('--dry-run')) {
    console.log(JSON.stringify(todo, null, 2))
    return
  }
  run('gh', ['label', 'create', 'forge', '--force', '--description', 'Feature tracked by forge'], dir)
  for (const t of todo) {
    console.log(`${t.id} → ${run('gh', ['issue', 'create', '--title', t.title, '--body', t.body, '--label', 'forge'], dir)}`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2))
