// The live A/B bench (evals/bench.mjs) decides whether a retro's harness change replaces
// the old harness. These tests pin its gate rule, case validation, holdout protection and
// the runner end to end against a stubbed claude binary — no tokens spent.
import { test, suite, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide, parseCase, bench, render, COST_DROP, DECISIONS } from '../evals/bench.mjs'

const r = (pass, costUsd = 0.1) => ({ pass, costUsd, tokens: 1000, ms: 1000 })
const kase = (id, base, cand, extra = {}) => ({ id, holdout: false, base, cand, ...extra })
const hold = (base, cand, extra = {}) => ({ id: 'h-secret', holdout: true, base, cand, ...extra })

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

  test('no change is not better; cheaper counts only past the noise threshold', () => {
    const same = c => [kase('a', [r(true)], [r(true, c)]), hold([r(true)], [r(true, c)])]
    assert.equal(decide(same(0.1)).verdict, 'unproven')
    assert.equal(decide(same(0.1 * (1 - COST_DROP / 2))).verdict, 'unproven', 'half the threshold is noise')
    const cheap = decide(same(0.1 * (1 - COST_DROP) - 0.001))
    assert.equal(cheap.verdict, 'adopt')
    assert.match(cheap.reasons[0], /cost down/)
  })

  test('benchmark errors and a missing holdout fail closed', () => {
    const errored = { ...r(false), error: 'timed out' }
    assert.equal(decide([kase('a', [r(true)], [errored]), hold([r(true)], [r(true)])]).verdict, 'error')
    assert.equal(decide([kase('a', [r(false)], [r(true)], { reBase: [r(false)], reCand: [r(true)] })]).verdict, 'error')
  })
})

suite('bench cases: parseCase()', () => {
  const ok = { id: 'a-case', prompt: 'go', checks: [{ output: 'x' }] }
  const parse = c => parseCase(JSON.stringify(c), 'c.json')
  test('valid case loads; bad shapes and escaping paths are refused', () => {
    assert.equal(parse(ok).id, 'a-case')
    assert.throws(() => parse({ ...ok, id: 'Bad Id' }), /kebab-case/)
    assert.throws(() => parse({ ...ok, checks: [] }), /at least one check/)
    assert.throws(() => parse({ ...ok, checks: [{ shell: 'rm -rf /' }] }), /unknown check/)
    assert.throws(() => parse({ ...ok, files: { '../x': '' } }), /escapes the workspace/)
    assert.throws(() => parse({ ...ok, checks: [{ file: '/etc/passwd' }] }), /escapes the workspace/)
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
const good = mode !== 'bad'
if (good) writeFileSync('out.txt', 'done')
console.log(JSON.stringify({ type: 'system', subtype: 'init', plugins }))
console.log(JSON.stringify({ type: 'result', is_error: false, result: good ? 'ALPHA done' : 'nope',
  total_cost_usd: mode === 'cheap' ? 0.05 : 0.1, duration_ms: 500, usage: { input_tokens: 10, output_tokens: 5 } }))
`

suite('bench runner: stubbed claude, real git', () => {
  let tmp, repo, stub
  const g = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, stdio: 'pipe' })
  const setMode = m => writeFileSync(join(repo, 'skills', 'demo', 'SKILL.md'), `# demo\nMODE ${m}\n`)
  const caseJson = (id, prompt) => JSON.stringify({ id, prompt, checks: [{ output: 'ALPHA' }, { file: 'out.txt', match: 'done' }] })
  const run = (extra = {}) => bench({ root: repo, claude: [process.execPath, stub], timeoutMs: 30_000, ...extra })

  before(() => {
    tmp = mkdtempSync(join(tmpdir(), 'forge-bench-test-'))
    repo = join(tmp, 'repo'); stub = join(tmp, 'claude-stub.mjs')
    writeFileSync(stub, STUB)
    for (const d of ['skills/demo', '.claude-plugin', 'evals/bench/dev', 'evals/bench/holdout']) mkdirSync(join(repo, d), { recursive: true })
    writeFileSync(join(repo, '.claude-plugin', 'plugin.json'), '{"name":"forge"}')
    writeFileSync(join(repo, 'evals/bench/dev/alpha.json'), caseJson('alpha', 'do it'))
    writeFileSync(join(repo, 'evals/bench/holdout/hidden.json'), caseJson('hidden-case-zq', 'SECRET PROMPT ZQ'))
    setMode('good')
    execFileSync('git', ['init', '-q'], { cwd: repo })
    g('add', '-A'); g('commit', '-qm', 'base')
  })
  after(() => {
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
    assert.match(out, /holdout passes \(1 cases\) \| 1\/1 \| 0\/1/)
    const log = readFileSync(join(repo, DECISIONS), 'utf8')
    assert.match(log, /\| make demo worse \| reject \| 1\/1 -> 0\/1 \| 1\/1 -> 0\/1 \|/)
    assert.doesNotMatch(log, /hidden-case-zq/)
    rmSync(join(repo, DECISIONS))
  })

  test('identical behaviour is unproven; a clearly cheaper candidate is adopted', async () => {
    assert.equal((await run()).verdict, 'unproven')
    setMode('cheap')
    const o = await run()
    setMode('good')
    assert.equal(o.verdict, 'adopt', o.reasons.join('; '))
    assert.match(o.reasons[0], /cost down -50%/)
  })

  test('a candidate that edits or adds holdout cases is refused before any run', async () => {
    const f = join(repo, 'evals/bench/holdout/hidden.json')
    const orig = readFileSync(f, 'utf8')
    writeFileSync(f, caseJson('hidden-case-zq', 'easier'))
    assert.equal((await run()).verdict, 'error')
    writeFileSync(f, orig)
    writeFileSync(join(repo, 'evals/bench/holdout/new.json'), caseJson('new', 'x'))
    const o = await run()
    rmSync(join(repo, 'evals/bench/holdout/new.json'))
    assert.equal(o.verdict, 'error')
    assert.match(o.reasons[0], /modifies the holdout/)
    assert.equal((await run({ holdoutDir: join(repo, 'evals') })).verdict, 'error', 'a private holdout inside the repo is refused')
  })

  test('a private holdout dir outside the repo is loaded', async () => {
    const priv = join(tmp, 'private-holdout'); mkdirSync(priv, { recursive: true })
    writeFileSync(join(priv, 'p.json'), caseJson('private-one', 'x'))
    const o = await run({ holdoutDir: priv })
    assert.equal(o.holdout.n, 2)
    assert.equal(o.verdict, 'unproven')
  })

  test('a foreign plugin in the session breaks isolation and fails closed', async () => {
    process.env.STUB_FOREIGN = join(tmp, 'elsewhere')
    try {
      const o = await run()
      assert.equal(o.verdict, 'error')
      assert.match(o.reasons[0], /isolation broken/)
    } finally { delete process.env.STUB_FOREIGN }
    assert.ok(!existsSync(join(repo, DECISIONS)), 'no --log, no log write')
  })
})
