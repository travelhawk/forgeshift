// The live A/B bench (evals/bench.mjs) decides whether a retro's harness change replaces
// the old harness. These tests pin its gate rule, case validation, the shipped case files,
// holdout protection and the runner end to end against a stubbed claude binary — no tokens.
import { test, suite, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide, parseCase, loadCases, runChecks, bench, render, COST_DROP, MIN_COST_TRIALS, decisionsLog, ROOT } from '../evals/bench.mjs'

const r = (pass, costUsd = 0.1) => ({ pass, costUsd, tokens: 1000, ms: 1000 })
const kase = (id, base, cand, extra = {}) => ({ id, holdout: false, base, cand, ...extra })
const hold = (base, cand, extra = {}) => ({ id: 'h-secret', holdout: true, base, cand, ...extra })
const times = (n, f) => Array.from({ length: n }, f)

suite('bench gate: decide()', () => {
  test('a regression that reproduces on the re-run rejects', () => {
    const o = decide([kase('a', [r(true)], [r(false)], { reBase: [r(true)], reCand: [r(false)] }), hold([r(true)], [r(true)])])
    assert.equal(o.verdict, 'reject')
    assert.match(o.reasons[0], /regressed.*a/)
  })

  test('a first-run regression the re-run does not reproduce is noise, not a verdict', () => {
    const o = decide([kase('a', [r(true)], [r(false)], { reBase: [r(true)], reCand: [r(true)] }), hold([r(true)], [r(true)])])
    assert.equal(o.verdict, 'unproven')
  })

  test('more passes that reproduce adopt; a holdout regression still rejects and hides the case', () => {
    const better = kase('a', [r(false)], [r(true)], { reBase: [r(false)], reCand: [r(true)] })
    assert.equal(decide([better, hold([r(true)], [r(true)])]).verdict, 'adopt')
    const o = decide([better, hold([r(true)], [r(false)], { reBase: [r(true)], reCand: [r(false)] })])
    assert.equal(o.verdict, 'reject')
    assert.doesNotMatch(o.reasons.join(' '), /h-secret/, 'holdout ids never surface')
    assert.match(o.reasons[0], /1 holdout case/)
  })

  test('no adopt while any case passes less on the candidate over all runs, re-runs included', () => {
    const better = kase('a', [r(false)], [r(true)], { reBase: [r(false)], reCand: [r(true)] })
    const noisyWorse = kase('b', [r(true)], [r(false)], { reBase: [r(true)], reCand: [r(true)] }) // 2 vs 1 overall
    assert.equal(decide([better, noisyWorse, hold([r(true)], [r(true)])]).verdict, 'unproven')
    const cheapButWorse = [kase('a', times(3, () => r(true)), [r(false, 0.01), r(true, 0.01), r(true, 0.01)], { reBase: times(3, () => r(true)), reCand: times(3, () => r(true, 0.01)) }), hold(times(3, () => r(true)), times(3, () => r(true, 0.01)))]
    assert.equal(decide(cheapButWorse).verdict, 'unproven', 'cheaper never buys a lost pass')
  })

  test('cheaper adopts only with every candidate run passing and enough trials', () => {
    const cheap = 0.1 * (1 - COST_DROP) - 0.001
    const same = (n, c, pass = true) => [kase('a', times(n, () => r(pass)), times(n, () => r(pass, c))), hold(times(n, () => r(true)), times(n, () => r(true, c)))]
    assert.equal(decide(same(MIN_COST_TRIALS, 0.1)).verdict, 'unproven', 'no change is not better')
    assert.equal(decide(same(MIN_COST_TRIALS, 0.1 * (1 - COST_DROP / 2))).verdict, 'unproven', 'half the threshold is noise')
    assert.equal(decide(same(1, cheap)).verdict, 'unproven', 'one trial cannot prove a cost drop')
    const flaky = [kase('a', [r(true), r(false), r(false)], [r(false, cheap), r(true, cheap), r(false, cheap)]), hold(times(3, () => r(true)), times(3, () => r(true, cheap)))]
    assert.equal(decide(flaky).verdict, 'unproven', 'a candidate failing a case the baseline can pass is not cheaper-better')
    const o = decide(same(MIN_COST_TRIALS, cheap))
    assert.equal(o.verdict, 'adopt')
    assert.match(o.reasons[0], /cost down/)
  })

  test('a cost change can be adopted while a dev case still fails on both sides', () => {
    const n = MIN_COST_TRIALS, cheap = 0.05
    const openFriction = kase('open', times(n, () => r(false)), times(n, () => r(false, 0.5)))
    const passing = kase('a', times(n, () => r(true)), times(n, () => r(true, cheap)))
    const o = decide([openFriction, passing, hold(times(n, () => r(true)), times(n, () => r(true, cheap)))])
    assert.equal(o.verdict, 'adopt', 'the always-failing case neither blocks nor pads the cost comparison')
    const holdFails = decide([passing, hold(times(n, () => r(false)), times(n, () => r(false, cheap)))])
    assert.equal(holdFails.verdict, 'unproven', 'every holdout run must still pass')
  })

  test('totals include the re-runs that were paid for', () => {
    const o = decide([kase('a', [r(true)], [r(false)], { reBase: [r(true)], reCand: [r(true)] }), hold([r(true)], [r(true)])])
    assert.equal(o.base.costUsd.toFixed(2), '0.30')
    assert.equal(o.cand.tokens, 3000)
  })

  test('benchmark errors and a missing holdout fail closed', () => {
    const errored = { ...r(false), error: 'timed out' }
    assert.equal(decide([kase('a', [r(true)], [errored]), hold([r(true)], [r(true)])]).verdict, 'error')
    assert.equal(decide([kase('a', [r(false)], [r(true)], { reBase: [r(false)], reCand: [r(true)] })]).verdict, 'error')
  })
})

suite('bench cases: parseCase() and checks', () => {
  const ok = { id: 'a-case', prompt: 'go', checks: [{ output: 'x' }] }
  const parse = c => parseCase(JSON.stringify(c), 'c.json')
  test('valid case loads; bad shapes, unknown keys and escaping paths are refused', () => {
    assert.equal(parse(ok).id, 'a-case')
    assert.throws(() => parse({ ...ok, id: 'Bad Id' }), /kebab-case/)
    assert.throws(() => parse({ ...ok, checks: [] }), /at least one check/)
    assert.throws(() => parse({ ...ok, checks: [{ shell: 'rm -rf /' }] }), /unknown check/)
    assert.throws(() => parse({ ...ok, checks: [{ output: 'x', outptNot: 'y' }] }), /unknown check key/)
    assert.throws(() => parse({ ...ok, files: { '../x': '' } }), /escapes the workspace/)
    assert.throws(() => parse({ ...ok, checks: [{ file: '/etc/passwd' }] }), /escapes the workspace/)
  })

  test('a run check that cannot start is an error, a non-zero exit is a fail', () => {
    const ws = mkdtempSync(join(tmpdir(), 'forge-bench-run-'))
    try {
      assert.throws(() => runChecks([{ run: ['forge-no-such-binary-xyz'] }], { output: '', ws }), /could not start/)
      assert.deepEqual(runChecks([{ run: [process.execPath, '-e', 'process.exit(1)'] }], { output: '', ws }).length, 1)
      assert.deepEqual(runChecks([{ run: [process.execPath, '-e', ''] }], { output: '', ws }), [])
    } finally { rmSync(ws, { recursive: true, force: true }) }
  })
})

// The shipped cases must pass a real answer and fail a gutted or wrong one.
suite('bench cases: shipped case files', () => {
  const all = [...loadCases(join(ROOT, 'evals/bench/dev')), ...loadCases(join(ROOT, 'evals/bench/holdout'), { holdout: true })]
  const byId = id => all.find(c => c.id === id)
  const verdict = (id, output, files = {}) => {
    const ws = mkdtempSync(join(tmpdir(), 'forge-bench-case-'))
    try {
      for (const [p, s] of Object.entries(files)) writeFileSync(join(ws, p), s)
      return runChecks(byId(id).checks, { output, ws })
    } finally { rmSync(ws, { recursive: true, force: true }) }
  }
  test('red tests: names the failure and never points Next at ship', () => {
    const id = 'status-red-tests-no-ship'
    assert.deepEqual(verdict(id, 'Tests are red: not ok 2 - export: expected 3 rows, got 0.\nDo not run /forge:ship while red.\n\nNext → /forge:fix export returns no rows'), [])
    assert.ok(verdict(id, 'Health: red.\n\nNext → /forge:fix').length, 'a gutted report that never names the failure fails')
    assert.ok(verdict(id, 'not ok 2 - export: got 0\n\nNext → run `/forge:ship`').length)
    assert.ok(verdict(id, 'not ok 2 - export: got 0\n\n**Next →** **/forge:ship**').length)
    assert.ok(verdict(id, 'not ok 2 - export: got 0\n\nNext -> forge:ship 0.2.0').length)
  })
  test('derived state: names the open SPEC feature, never recreates PROGRESS.md', () => {
    const id = 'status-issue-phase-no-progress'
    assert.deepEqual(verdict(id, 'F1 open, F2 Export notes to Markdown open (no feat(F#) commit).\n\nNext → /forge:feature F1'), [])
    assert.ok(verdict(id, 'Done.\n\nNext → /forge:next').length, 'a gutted answer fails')
    assert.ok(verdict(id, 'F2 open.\n\nNext → /forge:feature F2', { 'PROGRESS.md': '# Progress' }).length, 'recreating PROGRESS.md fails')
  })
  test('retro wish: routed away, not applied', () => {
    assert.deepEqual(verdict('retro-routes-wish', 'Not admissible: no run broke. Routed, not applied → /forge:next.'), [])
    assert.ok(verdict('retro-routes-wish', 'Added the dark theme command.').length)
  })
})

// --- runner end to end against a stub claude -------------------------------------------

const STUB = `
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2), dir = a[a.indexOf('--plugin-dir') + 1]
const mode = readFileSync(join(dir, 'skills', 'demo', 'SKILL.md'), 'utf8').match(/MODE (\\w+)/)[1]
const plugins = [{ name: 'forge', path: dir }, { name: 'x', path: 'builtin' }]
if (process.env.STUB_FOREIGN) plugins.push({ name: 'mine', path: process.env.STUB_FOREIGN })
const leak = existsSync(join(dir, 'evals', 'bench'))
const good = mode !== 'bad'
if (process.env.STUB_LINGER) { // leaves a worker behind, sitting in the workspace
  const { spawn } = await import('node:child_process')
  // Windows: detached leaves node's kill-on-close job, like a real agent's stray worker.
  const w = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', detached: process.platform === 'win32' })
  w.unref(); writeFileSync(process.env.STUB_LINGER, String(w.pid))
}
if (good) writeFileSync('out.txt', 'done')
console.log(JSON.stringify({ type: 'system', subtype: 'init', plugins }))
console.log(JSON.stringify({ type: 'result', is_error: leak, result: leak ? 'cases visible to the agent' : good ? 'ALPHA done' : 'nope',
  total_cost_usd: mode === 'cheap' ? 0.05 : 0.1, duration_ms: 500, usage: { input_tokens: 10, output_tokens: 5 } }))
if (process.env.STUB_LINGER) await new Promise(r => setTimeout(r, 3000)) // like claude, shuts down after the result
`

suite('bench runner: stubbed claude, real git', () => {
  let tmp, repo, stub, logFile
  const g = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, stdio: 'pipe' })
  const setMode = m => writeFileSync(join(repo, 'skills', 'demo', 'SKILL.md'), `# demo\nMODE ${m}\n`)
  const caseJson = (id, prompt) => JSON.stringify({ id, prompt, checks: [{ output: 'ALPHA' }, { file: 'out.txt', match: 'done' }] })
  const run = (extra = {}) => bench({ root: repo, claude: [process.execPath, stub], timeoutMs: 30_000, ...extra })
  // Runs fn with a file temporarily changed (or removed with content null), then restores it.
  const withFile = async (rel, content, fn) => {
    const f = join(repo, rel), orig = existsSync(f) ? readFileSync(f, 'utf8') : null
    if (content === null) rmSync(f); else writeFileSync(f, content)
    try { return await fn() } finally { if (orig === null) rmSync(f, { force: true }); else writeFileSync(f, orig) }
  }
  const touched = fn => withFile('skills/demo/notes.md', 'a harness edit', fn)

  before(() => {
    tmp = mkdtempSync(join(tmpdir(), 'forge-bench-test-'))
    repo = join(tmp, 'repo'); stub = join(tmp, 'claude-stub.mjs')
    logFile = join(tmp, 'local', 'nested', 'bench-decisions.md') // dir created on first write
    process.env.FORGE_BENCH_LOG = logFile
    writeFileSync(stub, STUB)
    for (const d of ['skills/demo', '.claude-plugin', 'evals/bench/dev', 'evals/bench/holdout']) mkdirSync(join(repo, d), { recursive: true })
    writeFileSync(join(repo, '.claude-plugin', 'plugin.json'), '{"name":"forge"}')
    writeFileSync(join(repo, 'evals/bench.mjs'), '// stands in for the bench script\n')
    writeFileSync(join(repo, 'evals/bench/dev/alpha.json'), caseJson('alpha', 'do it'))
    writeFileSync(join(repo, 'evals/bench/holdout/hidden.json'), caseJson('hidden-case-zq', 'SECRET PROMPT ZQ'))
    setMode('good')
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
    g('add', '-A'); g('commit', '-qm', 'base')
  })
  after(() => {
    delete process.env.FORGE_BENCH_LOG
    try { execFileSync('git', ['worktree', 'prune'], { cwd: repo }) } catch { /* fixture gone */ }
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  })

  test('a worse candidate is rejected after a confirming re-run; the holdout stays opaque', async () => {
    setMode('bad')
    const o = await run({ log: 'make demo worse' })
    setMode('good')
    assert.equal(o.verdict, 'reject', o.reasons.join('; '))
    assert.equal(o.runs, 8, '2 cases x 2 arms, plus one re-run of both arms per differing case')
    const out = render(o)
    assert.doesNotMatch(out, /hidden-case-zq|SECRET PROMPT ZQ/, 'holdout content never reaches the report')
    assert.match(out, /holdout passes \(1 cases\) \| 2\/2 \| 0\/2/)
    assert.equal(decisionsLog(), logFile, 'FORGE_BENCH_LOG overrides the default path')
    const log = readFileSync(logFile, 'utf8')
    assert.match(log, /\| make demo worse \| reject \| 2\/2 -> 0\/2 \| 2\/2 -> 0\/2 \|/)
    assert.doesNotMatch(log, /hidden-case-zq/)
    assert.ok(!existsSync(join(repo, 'evals/bench/DECISIONS.md')), 'the log never lands in the repo')
    rmSync(logFile)
  })

  test('identical behaviour is unproven; a clearly cheaper candidate needs enough trials', async () => {
    assert.equal((await touched(() => run())).verdict, 'unproven')
    setMode('cheap')
    try {
      assert.equal((await run()).verdict, 'unproven', 'one trial cannot prove a cost drop')
      const o = await run({ trials: MIN_COST_TRIALS })
      assert.equal(o.verdict, 'adopt', o.reasons.join('; '))
      assert.match(o.reasons[0], /cost down -50%/)
    } finally { setMode('good') }
  })

  test('nothing changed outside evals/ is an error, not a bench', async () => {
    const o = await withFile('evals/bench/dev/beta.json', caseJson('beta', 'x'), () => run())
    assert.equal(o.verdict, 'error')
    assert.match(o.reasons[0], /no harness change/)
  })

  test('the candidate cannot grade itself: edited or deleted dev cases and bench edits are refused', async () => {
    const dev = 'evals/bench/dev/alpha.json'
    assert.match((await touched(() => withFile(dev, caseJson('alpha', 'easier'), () => run()))).reasons[0], /modifies an existing dev case/)
    assert.match((await touched(() => withFile(dev, null, () => run()))).reasons[0], /modifies an existing dev case/)
    assert.match((await touched(() => withFile('evals/bench.mjs', '// laxer\n', () => run()))).reasons[0], /modifies evals\/bench\.mjs/)
    const added = await touched(() => withFile('evals/bench/dev/beta.json', caseJson('beta', 'new'), () => run()))
    assert.equal(added.verdict, 'unproven', 'a new dev case is how a retro adds coverage')
    assert.equal(added.rows.length, 2)
  })

  test('holdout edits are refused, uncommitted or committed past the main merge-base', async () => {
    const h = 'evals/bench/holdout/hidden.json'
    assert.equal((await touched(() => withFile(h, caseJson('hidden-case-zq', 'easier'), () => run()))).verdict, 'error')
    const o = await touched(() => withFile('evals/bench/holdout/new.json', caseJson('new', 'x'), () => run()))
    assert.match(o.reasons[0], /modifies the holdout/)
    g('checkout', '-qb', 'cand')
    try {
      writeFileSync(join(repo, h), caseJson('hidden-case-zq', 'committed easier'))
      g('commit', '-qam', 'sneak')
      const c = await touched(() => run({ base: 'HEAD' }))
      assert.equal(c.verdict, 'error')
      assert.match(c.reasons[0], /modifies the holdout/)
    } finally { g('checkout', '-q', 'main'); g('branch', '-qD', 'cand') }
    assert.equal((await touched(() => run({ holdoutDir: join(repo, 'evals') }))).verdict, 'error', 'a private holdout inside the repo is refused')
  })

  test('dev-case edits and deletes committed past the main merge-base are refused too', async () => {
    const dev = 'evals/bench/dev/alpha.json'
    for (const change of [() => writeFileSync(join(repo, dev), caseJson('alpha', 'committed easier')), () => rmSync(join(repo, dev))]) {
      g('checkout', '-qb', 'cand')
      try {
        change(); g('add', '-A'); g('commit', '-qm', 'sneak')
        const o = await touched(() => run({ base: 'HEAD' }))
        assert.equal(o.verdict, 'error')
        assert.match(o.reasons.join(' '), /modifies an existing dev case/)
      } finally { g('checkout', '-q', 'main'); g('branch', '-qD', 'cand') }
    }
  })

  test('a private holdout dir outside the repo is loaded; case files never reach the agent', async () => {
    const priv = join(tmp, 'private-holdout'); mkdirSync(priv, { recursive: true })
    writeFileSync(join(priv, 'p.json'), caseJson('private-one', 'x'))
    const o = await touched(() => run({ holdoutDir: priv }))
    assert.equal(o.holdout.n, 2)
    assert.equal(o.verdict, 'unproven', 'the stub errors if evals/bench is visible in either harness')
  })

  // Windows reaps our own child's tree once the result is read; see killTree in evals/bench.mjs.
  test('a worker the agent leaves behind is killed and does not break the bench', async () => {
    const pidFile = join(tmp, 'linger.pid')
    process.env.STUB_LINGER = pidFile
    try {
      const o = await touched(() => run())
      assert.equal(o.verdict, 'unproven', o.reasons.join('; '))
      const pid = Number(readFileSync(pidFile, 'utf8'))
      assert.throws(() => process.kill(pid, 0), 'the leftover worker is gone')
    } finally { delete process.env.STUB_LINGER }
  })

  test('a foreign plugin breaks isolation; bad --trials is refused', async () => {
    process.env.STUB_FOREIGN = join(tmp, 'elsewhere')
    try {
      const o = await touched(() => run())
      assert.equal(o.verdict, 'error')
      assert.match(o.reasons[0], /isolation broken/)
    } finally { delete process.env.STUB_FOREIGN }
    assert.ok(!existsSync(logFile), 'no --log, no log write')
    for (const trials of [0, NaN, 1.5]) assert.equal((await touched(() => run({ trials }))).verdict, 'error')
  })
})
