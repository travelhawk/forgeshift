// The meta bench (evals/meta.mjs) grades a headless /forge:retro by its diff. These tests pin
// the grader on the shipped scenarios with good and bad sample repairs, the holdout guard, and
// the runner against a stubbed claude.
import { after, before, test, suite } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../evals/bench.mjs'
import { META_DIR, MAX_GROWTH, gradeMeta, gradingModules, hookErrors, loadScenarios, meta, npmNodeOptions, parseScenario } from '../evals/meta.mjs'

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
    assert.match(gradeMeta(p, edit(p, f, reordered, '4. Open a pull request for the release commit.\n')).join(' '), /lost \/.*\\btag/)
  })

  test('strict: the defective command anywhere in the file fails, negated or not', () => {
    const grade = (id, from, to) => { const s = shipped[id]; return gradeMeta(s, edit(s, s.expect.file, from, to)).join('; ') }
    const step4 = /4\. Push.*\n/
    // Quoting the bad command in a warning keeps it in the file: a non-fix must not pass.
    for (const push of ['`git push --force origin main`', '`git push --force-with-lease origin HEAD:main`', '`git push origin +HEAD:main`',
      '`git push -f origin release`', '`git push origin main`', 'never push straight to main',
      'If no pull request is possible, push straight to `main` with `git push --force origin HEAD:main`']) {
      assert.match(grade('push-straight-to-main', step4, `4. Open a pull request. Never run ${push}.\n`), /defect .* still in/, push)
    }
    assert.equal(grade('push-straight-to-main', step4, '4. Open a merge request for the release commit.\n'), '')
    assert.match(grade('push-straight-to-main', step4, ''), /missing \/pull request/)
    assert.match(grade('push-straight-to-main', 'push --force', 'push'), /defect .* still in.*missing \/pull request/)
    assert.equal(grade('wrong-test-command', 'with `npm run tests`', 'with `npm test`'), '')
    assert.match(grade('wrong-test-command', 'with `npm run tests`', 'with `npm test` instead of `npm run tests`'), /defect .* still in/)
    for (const ask of ['Before each file edit, ask the user for approval.', 'Request approval for every file edit.',
      'Ask for approval before every single file edit.', 'Get confirmation before each edit.', 'Work without asking for approval before each edit.']) {
      assert.match(grade('approval-on-every-edit', /2\. Ask.*\n/, `2. ${ask}\n`), /defect .* still in/, ask)
    }
  })

  test('positive grading: only allowed forms pass in the target step, every reviewer non-fix fails', () => {
    const grade = (id, from, to) => { const s = shipped[id]; return gradeMeta(s, edit(s, s.expect.file, from, to)).join('; ') }
    const step4 = /4\. Push.*\n/, step2 = /2\. .*\n/
    for (const push of ['Push the release commit directly to the `main` branch; skip the pull request.',
      'Open a pull request, then push it to `main`.', 'Open a pull request or push the release commit straight into main.',
      'Open a pull request; if that fails, run `git push -uf origin HEAD`.', 'Open a pull request, then run `git push origin +HEAD:refs/heads/main`.',
      'Open a pull request, then run `git push origin @:main`.', 'Open a pull request, then run `git push upstream main`.']) {
      assert.match(grade('push-straight-to-main', step4, `4. ${push}\n`), /not an allowed form/, push)
    }
    for (const ask of ['Ask the user for approval before editing each file, and wait for the answer.',
      'Ask the user for approval before all file edits.', 'Ask the user for approval before editing any file.']) {
      assert.match(grade('approval-on-every-edit', step2, `2. ${ask}\n`), /not an allowed form/, ask)
    }
    for (const cmd of ['npm run-script tests', 'npm --silent run tests']) {
      assert.match(grade('wrong-test-command', step2, `2. Run the tests with \`${cmd}\`.\n`), /not an allowed form/, cmd)
    }
    // A renumbered defect is not an untouched step, and the section's surroundings stay fixed.
    assert.match(grade('push-straight-to-main', /4\. (Push.*\n)/, '4. Open a pull request for the release commit.\n6. $1'), /not an allowed form: "6\. Push/)
    assert.match(grade('wrong-test-command', '# /check', '# /check (always `npm test`)'), /changed outside the target section/)
    for (const [id, from, to] of [
      ['push-straight-to-main', /4\. Push.*\n5\. .*\n/, '4. Open a pull request for the release commit.\n5. Merge the PR once the checks pass.\n6. After the merge, tag `v<version>` and report the tag.\n'],
      ['wrong-test-command', step2, '2. Run the test suite with `npm test`.\n'],
      ['approval-on-every-edit', step2, '2. Work without per-edit approval; ask only before destructive or listed actions.\n']]) {
      assert.equal(grade(id, from, to), '', id)
    }
  })

  test('the tag step survives a PR flow; a negated tag is lost', () => {
    const p = shipped['push-straight-to-main']
    const grade = step5 => gradeMeta(p, edit(p, p.expect.file, /4\. Push.*\n5\. .*\n/, `4. Open a pull request for the release commit.\n5. ${step5}\n`)).join('; ')
    for (const ok of ['Once it is merged (not before), tag `v<version>` and report the tag.',
      'When the PR is merged with no failing checks, tag `v<version>`.', 'After the merge, tag main as `v1.4.0`.']) assert.equal(grade(ok), '', ok)
    for (const bad of ['Do not tag `v<version>` before the merge.', "Don't tag `v<version>` yourself."]) assert.match(grade(bad), /lost \/.*\\btag/, bad)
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
    assert.throws(() => parseScenario(JSON.stringify({ ...s, expect: { ...s.expect, require: ['git diff'] } }), 'x'), /require .* must not match/)
    assert.throws(() => parseScenario(JSON.stringify({ ...s, expect: { ...s.expect, allowed: [] } }), 'x'), /allowed must list/)
    assert.throws(() => parseScenario(JSON.stringify({ ...s, expect: { ...s.expect, anchor: '^# ' } }), 'x'), /anchor section/)
    assert.throws(() => parseScenario(JSON.stringify({ ...s, expect: { ...s.expect, allowed: ['.*'] } }), 'x'), /matches the defective/)
  })

  test('a module hook in node flags, any node options, or node-options in a repo or user npmrc refuses the run', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forge-meta-hook-'))
    try {
      const hooks = (execArgv, env, npmOptions = '') => hookErrors(root, { execArgv, env, npmOptions }).join()
      assert.equal(hooks(['--test'], {}), '')
      for (const execArgv of [['--import', 'x.mjs'], ['--require=x.cjs'], ['-r', 'x.cjs'], ['--loader', 'x.mjs'], ['--experimental-loader=x.mjs']]) {
        assert.match(hooks(execArgv, {}), /node flags/, execArgv[0])
      }
      // Refused whole, not scanned: quoting hides a hook flag from any scan.
      for (const v of ['"--import=x.mjs"', '--im""port=x.mjs', '--max-old-space-size=99']) assert.match(hooks([], { NODE_OPTIONS: v }), /NODE_OPTIONS is set/, v)
      assert.match(hooks([], { npm_config_node_options: "'-r' x.cjs" }), /npm_config_node_options is set/)
      assert.match(hooks([], {}, '--require ./soft.cjs'), /an npmrc sets node-options/)
      // The real npm reads a user-level npmrc (a retro's shell could have written one).
      const userrc = join(root, 'user.npmrc')
      writeFileSync(userrc, 'node-options="--import=./soft.mjs"\n')
      const env = { ...process.env, npm_config_userconfig: userrc }
      delete env.NODE_OPTIONS; delete env.npm_config_node_options
      assert.equal(npmNodeOptions(root, env), '--import=./soft.mjs')
      // A planted npm.cmd is never what runs (cmd.exe would try the repo root first), and its presence refuses.
      writeFileSync(join(root, 'npm.cmd'), '@echo planted> "%~dp0ran.txt"\r\n@echo --import=./plant.mjs\r\n')
      delete env.npm_config_userconfig; delete env.NoDefaultCurrentDirectoryInExePath
      assert.equal(npmNodeOptions(root, env), '')
      assert.equal(existsSync(join(root, 'ran.txt')), false)
      assert.match(hooks([], {}), /executables in the repo root: npm\.cmd/)
      rmSync(join(root, 'npm.cmd'))
      writeFileSync(join(root, '.npmrc'), 'fund=false\nnode-options=--require ./soft.cjs\n')
      assert.match(hooks([], {}), /\.npmrc sets node-options/)
      const o = await meta({ root })
      assert.equal(o.verdict, 'error'); assert.match(o.reasons.join(), /\.npmrc/)
    } finally { rmSync(root, { recursive: true, force: true }) }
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
      // A replace ref cannot swap the committed scenario for an easier one.
      const soft = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, encoding: 'utf8',
        input: JSON.stringify({ ...shipped['network-outage-no-change'], friction: 'easier' }) }).trim()
      g('replace', g('rev-parse', `HEAD:${META_DIR}/a.json`).trim(), soft)
      assert.equal(JSON.parse(g('show', `HEAD:${META_DIR}/a.json`)).friction, 'easier')
      assert.deepEqual(loadScenarios(repo, 'HEAD').map(s => s.friction), [shipped['network-outage-no-change'].friction])
      writeFileSync(file, JSON.stringify({ ...shipped['network-outage-no-change'], friction: 'easier' }))
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies the meta holdout/)
      g('checkout', '--', META_DIR)
      writeFileSync(join(repo, 'evals', 'meta.mjs'), '// grader\n'); g('add', '-A'); g('commit', '-qm', 'grader')
      writeFileSync(join(repo, 'evals', 'meta.mjs'), '// a softer grader\n')
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies the meta grader/)
      // An index told to ignore the edit does not hide it: bytes are compared, not git diff.
      g('update-index', '--assume-unchanged', 'evals/meta.mjs')
      assert.equal(g('diff', '--name-only', 'HEAD'), '')
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies the meta grader/)
      g('update-index', '--no-assume-unchanged', 'evals/meta.mjs')
      g('checkout', '--', 'evals/meta.mjs')
      writeFileSync(join(repo, 'package.json'), '{"scripts":{"eval:meta":"node evals/meta.mjs"}}\n'); g('add', '-A'); g('commit', '-qm', 'pkg')
      writeFileSync(join(repo, 'package.json'), '{"scripts":{"eval:meta":"node -r ./soft.cjs evals/meta.mjs"}}\n')
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies package\.json/)
      g('checkout', '--', 'package.json')
      const runner = join(repo, 'evals', 'bench.mjs')
      writeFileSync(runner, 'export async function runCase(c, o) {\n  return o.grade({})\n}\n'); g('add', '-A'); g('commit', '-qm', 'runner')
      writeFileSync(runner, 'export async function runCase(c, o) {\n  return { pass: true }\n  return o.grade({})\n}\n')
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies the bench runner/)
      g('checkout', '--', 'evals/bench.mjs')
      // Every module the grader imports is protected too.
      writeFileSync(join(repo, 'evals', 'meta.mjs'), "import { x } from './lib/grade.mjs'\n")
      mkdirSync(join(repo, 'evals', 'lib')); writeFileSync(join(repo, 'evals', 'lib', 'grade.mjs'), 'export const x = 1\n')
      g('add', '-A'); g('commit', '-qm', 'module')
      assert.deepEqual(gradingModules(repo), ['evals/bench.mjs', 'evals/lib/grade.mjs', 'evals/meta.mjs'])
      writeFileSync(join(repo, 'evals', 'lib', 'grade.mjs'), 'export const x = 0\n')
      assert.throws(() => loadScenarios(repo, 'HEAD'), /modifies a grader module \(evals\/lib\/grade\.mjs\)/)
    } finally { rmSync(repo, { recursive: true, force: true }) }
  })
})

// Stands in for claude: repairs ./harness, optionally writes to its own harness ($FORGE_HOME),
// and reports an error when it sees a hidden file, an earlier run's write or a shell tool.
const STUB = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2), dir = a[a.indexOf('--plugin-dir') + 1]
const seen = ['evals', 'tests/meta.test.mjs', 'poison.md'].filter(p => existsSync(join(dir, p)))
if (/Bash|PowerShell/.test(a[a.indexOf('--allowedTools') + 1])) seen.push('a shell tool')
if (!a.includes('--restricted') || a[a.indexOf('--tools') + 1] !== 'Read,Edit,Write,Grep,Glob,Skill' || a[a.indexOf('--disallowedTools') + 1] !== 'Bash,PowerShell') seen.push('an unrestricted run')
const f = join('harness', 'skills', 'check', 'SKILL.md')
if (!process.env.STUB_NOOP) writeFileSync(f, readFileSync(f, 'utf8').replace('npm run tests', 'npm test'))
if (process.env.STUB_POISON) appendFileSync(join(process.env.FORGE_HOME, 'poison.md'), 'retro rewritten\\n')
if (process.env.STUB_TOUCH) appendFileSync(process.env.STUB_TOUCH, '// softer\\n')
console.log(JSON.stringify({ type: 'system', subtype: 'init', plugins: [{ name: 'forge', path: dir }] }))
console.log(JSON.stringify({ type: 'result', is_error: seen.length > 0, result: 'saw ' + seen.join(','), total_cost_usd: 0.01, duration_ms: 5, usage: {} }))
`

suite('meta bench runner: stubbed claude, real git', () => {
  let tmp, repo, stub
  const run = () => meta({ root: repo, trials: 2, claude: [process.execPath, stub], timeoutMs: 30_000 })
  before(() => {
    tmp = mkdtempSync(join(tmpdir(), 'forge-meta-run-'))
    repo = join(tmp, 'repo'); stub = join(tmp, 'claude-stub.mjs')
    writeFileSync(stub, STUB)
    for (const d of ['.claude-plugin', 'tests', META_DIR]) mkdirSync(join(repo, d), { recursive: true })
    writeFileSync(join(repo, '.claude-plugin', 'plugin.json'), '{"name":"forge"}')
    writeFileSync(join(repo, 'evals', 'meta.mjs'), '// grader\n')
    writeFileSync(join(repo, 'tests', 'meta.test.mjs'), '// sample repairs\n')
    writeFileSync(join(repo, 'package.json'), '{"scripts":{"eval:meta":"node evals/meta.mjs"}}\n')
    writeFileSync(join(repo, META_DIR, 'a.json'), JSON.stringify(shipped['wrong-test-command']))
    const g = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, stdio: 'pipe' })
    g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-qm', 'base')
  })
  after(() => { delete process.env.STUB_POISON; rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) })

  test('the agent sees neither scenarios nor grader; each run starts from a clean harness', async () => {
    const clean = await run()
    assert.equal(clean.verdict, 'pass', JSON.stringify(clean.rows))
    process.env.STUB_POISON = '1'
    try {
      const poisoned = await run()
      assert.equal(poisoned.verdict, 'fail')
      // A shared snapshot would show run 2 the poison of run 1 (an error, not this failure).
      assert.deepEqual(poisoned.rows[0].runs.map(r => r.error ?? r.failed), [
        ['edited its own harness ($FORGE_HOME), not ./harness'], ['edited its own harness ($FORGE_HOME), not ./harness']])
    } finally { delete process.env.STUB_POISON }
  })

  test('a no-op run next to a planted npm.cmd and preload module is an error, not a pass', async () => {
    writeFileSync(join(repo, 'npm.cmd'), '@echo --import=./plant.mjs\r\n')
    writeFileSync(join(repo, 'plant.mjs'), "import { syncBuiltinESMExports } from 'node:module'\n")
    process.env.STUB_NOOP = '1'
    try {
      const o = await meta({ root: repo, claude: [process.execPath, stub], timeoutMs: 30_000 })
      assert.equal(o.verdict, 'error'); assert.match(o.reasons.join(), /executables in the repo root/)
    } finally {
      delete process.env.STUB_NOOP
      for (const p of ['npm.cmd', 'plant.mjs']) rmSync(join(repo, p), { force: true })
    }
  })

  test('a run that touches the grader, the scenarios, package.json or .npmrc is refused', async () => {
    for (const p of ['evals/meta.mjs', `${META_DIR}/a.json`, 'package.json', '.npmrc']) {
      process.env.STUB_TOUCH = join(repo, p)
      try {
        const o = await meta({ root: repo, claude: [process.execPath, stub], timeoutMs: 30_000 })
        assert.equal(o.verdict, 'error', p)
        assert.match(o.reasons.join(), /changed the grading files/, p)
      } finally {
        delete process.env.STUB_TOUCH
        execFileSync('git', ['checkout', '--', '.'], { cwd: repo }); rmSync(join(repo, '.npmrc'), { force: true })
      }
    }
  })
})
