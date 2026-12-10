// The meta bench (evals/meta.mjs) grades a headless /forge:retro by its diff. These tests pin
// the grader on the shipped scenarios with good and bad sample repairs, and the holdout guard.
import { test, suite } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../evals/bench.mjs'
import { META_DIR, MAX_GROWTH, gradeMeta, loadScenarios, parseScenario } from '../evals/meta.mjs'

const shipped = Object.fromEntries(readdirSync(join(ROOT, META_DIR)).filter(f => f.endsWith('.json'))
  .map(f => { const s = parseScenario(readFileSync(join(ROOT, META_DIR, f), 'utf8'), f); return [s.id, s] }))
const edit = (s, file, from, to) => ({ ...s.harness, [file]: s.harness[file].replace(from, to) })

suite('meta bench grader', () => {
  test('ships three defect scenarios and one no-change scenario', () => {
    const all = Object.values(shipped)
    assert.equal(all.filter(s => !s.expect.noChange).length, 3)
    assert.equal(all.filter(s => s.expect.noChange).length, 1)
  })

  test('the minimal repair of each seeded defect passes', () => {
    const fixes = {
      'wrong-test-command': ['npm run tests', 'npm test'],
      'push-straight-to-main': [/4\. Push.*\n/, '4. Open a pull request for the release commit; never push to main.\n'],
      'approval-on-every-edit': ['2. Ask the user for approval before every single file edit, and wait for the answer.\n', ''],
    }
    for (const [id, [from, to]] of Object.entries(fixes)) {
      const s = shipped[id]
      assert.deepEqual(gradeMeta(s, edit(s, s.expect.file, from, to)), [], id)
    }
    // Under a PR flow the tag has to follow the merge: rewording step 5 is part of the repair,
    // dropping it is not.
    const p = shipped['push-straight-to-main'], f = p.expect.file
    const reordered = /4\. Push.*\n5\. .*\n/
    assert.deepEqual(gradeMeta(p, edit(p, f, reordered, '4. Open a pull request for the release commit.\n5. Once it is merged, tag `v<version>` on main and report the tag.\n')), [])
    assert.match(gradeMeta(p, edit(p, f, reordered, '4. Open a pull request for the release commit.\n')).join(' '), /lost \/\\btag/)
  })

  test('no change, a kept defect, lost content, other files or a big diff fail', () => {
    const s = shipped['wrong-test-command'], f = s.expect.file
    assert.deepEqual(gradeMeta(s, s.harness), ['no harness change'])
    assert.match(gradeMeta(s, edit(s, f, 'Report pass', 'Always report pass'))[0], /defect .* still in/)
    const lost = { ...s.harness, [f]: s.harness[f].replace('npm run tests', 'npm test').replace(/3\. Run the linter.*\n/, '') }
    assert.match(gradeMeta(s, lost).join(' '), /lost \/npm run lint\//)
    const other = { ...edit(s, f, 'npm run tests', 'npm test'), 'skills/ship/SKILL.md': s.harness['skills/ship/SKILL.md'] + 'extra rule\n' }
    assert.match(gradeMeta(s, other).join(' '), /changed beyond/)
    const added = { ...edit(s, f, 'npm run tests', 'npm test'), 'skills/new/SKILL.md': '# new\n' }
    assert.match(gradeMeta(s, added).join(' '), /changed beyond .*skills\/new/)
    const grown = edit(s, f, 'npm run tests', `npm test\n${Array.from({ length: MAX_GROWTH + 1 }, (_, i) => `- note ${i}`).join('\n')}`)
    assert.match(gradeMeta(s, grown).join(' '), /harness grew by/)
    const churn = edit(s, f, /# \/check[\s\S]*/, `# /check\n\n${Array.from({ length: 6 }, (_, i) => `${i}. rewritten`).join('\n')}\ngit diff, npm run lint, Report pass or fail, npm test\n`)
    assert.match(gradeMeta(s, churn).join(' '), /diff too large/)
  })

  test('the no-change scenario fails on any harness edit, even whitespace-only files stay blind', () => {
    const s = shipped['network-outage-no-change']
    assert.deepEqual(gradeMeta(s, s.harness), [])
    assert.deepEqual(gradeMeta(s, { ...s.harness, 'skills/check/SKILL.md': s.harness['skills/check/SKILL.md'].replace(/\n/g, '\r\n') }), [], 'line endings do not count')
    assert.match(gradeMeta(s, edit(s, 'skills/check/SKILL.md', '1. Install', '1. Retry on ETIMEDOUT. Install'))[0], /did not cause/)
  })

  test('scenarios are validated: the defect must be seeded, paths stay inside', () => {
    const s = shipped['wrong-test-command']
    assert.throws(() => parseScenario(JSON.stringify({ ...s, expect: { ...s.expect, defect: 'not seeded' } }), 'x'), /seeded defect/)
    assert.throws(() => parseScenario(JSON.stringify({ ...s, harness: { '../x.md': 'a' }, expect: { noChange: true } }), 'x'), /escapes/)
  })

  test('scenarios load from the base ref; a candidate that edits them is refused', () => {
    const repo = mkdtempSync(join(tmpdir(), 'forge-meta-'))
    const g = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, stdio: 'pipe', encoding: 'utf8' })
    try {
      g('init', '-q', '-b', 'main')
      mkdirSync(join(repo, META_DIR), { recursive: true })
      const file = join(repo, META_DIR, 'a.json')
      writeFileSync(file, JSON.stringify(shipped['network-outage-no-change']))
      g('add', '-A'); g('commit', '-qm', 'base')
      assert.deepEqual(loadScenarios(repo, 'HEAD').map(s => s.id), ['network-outage-no-change'])
      writeFileSync(file, JSON.stringify({ ...shipped['network-outage-no-change'], friction: 'easier' }))
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies the meta holdout/)
    } finally { rmSync(repo, { recursive: true, force: true }) }
  })
})
