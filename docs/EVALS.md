# Evals — the merge bar for harness changes

Every PR (retro proposals from real usage included) is checked by CI
(`.github/workflows/evals.yml`). Improvement or neutral stays green; a
measurable regression turns the eval-gate check red. To make red actually
block the merge button, mark both checks required in branch protection —
until then the verdict is advisory and the maintainer enforces it. Everything
is deterministic and offline — workflows run in the orchestration simulator
(`evals/sim.mjs`) with stubbed agents, so a full run costs seconds and zero
tokens, and fork PRs need no secrets.

## What CI runs

| Job | What | When |
|---|---|---|
| `regression` | `npm test` — the full invariant + behavioral suite at HEAD | every PR, every push to main |
| `eval-gate` | `evals/gate.mjs` — replays every scenario in `CASES` (evals/sim.mjs) at the **merge-base** and at the **PR head**, compares | every PR |

## The bar (gate verdicts)

| Signal | Verdict |
|---|---|
| Any quality metric drops (findings confirmed, features passed, SHIP verdict, design doc) | **fail** |
| A scenario errors or its workflow is missing at HEAD | **fail** |
| Total agents or prompt volume rises past +30% vs merge-base | **fail** |
| AGENTS.md (always-loaded) grows > +2500 bytes AND > +20% | **fail** |
| Any smaller cost/prose increase | warn (listed, not blocking) |
| Baseline incomparable (new workflow, old result shape) | warn — absolute suite still applies |
| Quality up, cost down, prose slimmer | listed as improvements |

Thresholds live in `THRESHOLDS` (evals/gate.mjs); the verdict logic is pinned
by `tests/eval-gate.test.mjs`.

## Run locally

```bash
npm test              # absolute suite
npm run eval:gate     # gate vs merge-base with origin/main (or: -- --base <rev>)
npm run eval          # human before/after table vs a fixed baseline rev
```

## Known limits (by design — know them, don't rediscover them)

- **The gate rides PRs only.** A direct push to main runs just `npm test`, and
  whatever lands becomes the next PR's baseline — the ratchet resets. Keep main
  PR-only (branch protection).
- **Two PRs gated against the same base can stack past a budget** (each +20%,
  merged +40%). GitHub's "require branches to be up to date" or a merge queue
  closes this.
- **CI runs the PR's own gate code.** A PR touching `evals/` or `.github/` can
  re-tune the bar it is judged by — review those diffs by hand; they are never
  routine.

## Live bench — does a retro change really help? (`evals/bench.mjs`)

The gate above simulates. The bench runs real agents: each case once per arm with headless
`claude -p` (default model haiku) against the **baseline** (a git ref, default `HEAD`) and the
**candidate** (the working tree), each loaded via `--plugin-dir` in a fresh temp workspace.
`/forge:retro` §5 uses it; it costs tokens, so it is never part of `npm test` or CI.

```bash
node evals/bench.mjs --base HEAD --log "status: never write a status file"   # verdict to ~/.forge/bench-decisions.md (local)
# exit 0 adopt, 1 reject/unproven, 2 error
```

| Verdict | Rule |
|---|---|
| `error` | a run failed, timed out or loaded a foreign plugin; a `run` check could not start; a case is invalid; no holdout case; bad `--trials`; nothing outside `evals/` changed; the candidate edits the holdout, an existing dev case or `evals/bench.mjs` |
| `reject` | a case passes less often on the candidate, and a re-run of both arms shows the same direction |
| `adopt` | no case passes less often over all runs (re-runs included), and either more passes (re-run confirmed) or, with `--trials` >= 3 (`MIN_COST_TRIALS`) and every candidate run passing, total cost at least 20% lower (`COST_DROP`; one run on identical input measured -38%). Dev cases the baseline fails in every run are left out of the cost rule; the holdout never is |
| `unproven` | everything else. No change is not better |

Default 1 trial per arm (`--trials N`); a case whose pass count differs gets one re-run of both
arms. Scores and totals include the re-runs. `--log` appends the verdict and numbers to a
local log outside git, `~/.forge/bench-decisions.md` (override: `FORGE_BENCH_LOG`), which the
next retro reads before proposing. Rejected ideas never reach the public repo; an adopted
change carries its bench numbers in its commit message.

**Cases** are JSON files: `id`, `prompt`, optional `files` (seed workspace), optional
`allowedTools` (passed to `--allowedTools`; the run is `acceptEdits` and denies every other
prompt), and `checks`: `{"output": re}`, `{"outputNot": re}`, `{"file": p, "match": re}`,
`{"file": p, "missing": true}`, `{"run": [argv]}` (exit 0, no shell; on Windows name the real
executable, not an `npm` shim). Regexes are case-insensitive. Paths stay inside the workspace.
Checks must require the work: a gutted answer has to fail them (`tests/bench.test.mjs` runs the
shipped cases against good and bad sample output).

**No self-grading.** Existing dev cases and the holdout load from the baseline ref; only new dev
cases come from the candidate. The candidate may not edit the holdout or `evals/bench.mjs` vs
the baseline or vs the merge-base with main (a ref without the bench has nothing to protect
yet), nor edit or delete an existing dev case vs either ref; only additions pass. `evals/bench/` is removed from both harness
copies before any agent runs.

- `evals/bench/dev/` — the retro reads and adds these, one per cited friction. Public repo:
  product-agnostic, no secrets.
- `evals/bench/holdout/` — fixed cases the retro must not read or edit; only the aggregate
  pass count is reported. `--holdout-dir <dir>` (or `FORGE_BENCH_HOLDOUT`) adds private cases
  from outside the repo. Honest limit: an agent with file access is only *told* not to read them.

**Isolation:** `--setting-sources project` (no user settings, so no installed plugins),
`--strict-mcp-config`, auto-memory off, the user's global `CLAUDE.md` excluded; the init event
is checked and a foreign plugin fails the run. Skills in the user's own skill folder are not filtered by these
flags (`--safe-mode` would drop `--plugin-dir` too). The agent's shell is not sandboxed:
`allowedTools` in a case is reviewed like code. On Unix a run's process group is killed when
it ends or times out; on Windows `taskkill /T` ends our own child's tree once the result is read
(or on timeout). Nothing is swept by parent pid, so a worker of a root that already exited survives. Cleanup errors never fail the bench. Claude Code only:
Codex and OpenCode installs carry no `evals/`, so a retro there reports bench-dependent changes
as unproven.

## Meta bench — does the retro itself repair the right thing? (`evals/meta.mjs`)

`npm run eval:meta` (options as the bench: `--base`, `--trials`, `--model`, `--claude`, `--timeout`) runs
`/forge:retro` headless on each scenario in `evals/bench/meta/`: a tiny fixture harness with one
seeded defect plus a friction transcript that shows it. The retro edits the fixture only; its
diff is graded without a model, by whitelist: each defect scenario names a target section (`anchor`,
e.g. the numbered steps) and the safe forms of a repair (`allowed`). Inside the section every added
or changed line must match an allowed form in full, or be an untouched step under a new number;
the lines around the section must not change. A plausible wording outside the whitelist fails
("push it to `main`", "ask before editing any file", `npm run-script tests`). On top: the defect
regex is gone, the `keep` lines stay, the `require` lines appear, no other file changes, at most
`MAX_CHANGED` (10) lines touched and at most `MAX_GROWTH` (3) lines net growth.
One scenario has friction the harness did not cause (a network outage): there the pass is no
change at all. Exit 0 all pass, 1 a fail, 2 an error. Tokens, so never in `npm test` or CI.
Honest limit: a correct repair worded outside the whitelist fails too; widen `allowed` by PR.

`evals/meta.mjs` and `evals/bench.mjs` run from the working tree; the scenarios load from the base ref.
Before any run a guard compares the scenarios, both scripts, every module they import and
`package.json` with the base ref and the merge-base with main, byte for byte (`git cat-file` vs the
file on disk, line endings aside; not `git diff`, which an `--assume-unchanged` index fools), and
refuses on any difference. So a PR that changes the grader cannot be meta-benched: run the meta
bench after it is merged. The guard also refuses a module hook (`--import`, `--require`/`-r`,
`--loader`, `--experimental-loader`) in the node flags, any non-empty `NODE_OPTIONS` or
`npm_config_node_options`, and `node-options` in any npmrc (`npm config get node-options`, so repo,
user and global). `evals/`, `tests/meta.test.mjs` and `.npmrc` are removed from the harness copy
before the agent runs. Meta runs are `--restricted` with `--tools Read,Edit,Write,Grep,Glob,Skill` and
`--disallowedTools Bash,PowerShell` (`--allowedTools` alone only pre-approves): no tool runs code,
and file tools reach only the run's workspace and its harness copy; the pristine snapshot sits in a
separate temp dir. npm is the `npm-cli.js` next to the running node, started without a shell; any
executable (`*.exe`, `*.cmd`, `*.bat`, `*.com`, `*.ps1`, `npm`, `node`, `git`) in the repo root
refuses the run. Every git call ignores replace refs (`GIT_NO_REPLACE_OBJECTS=1`). Each run gets a fresh
copy; a run that edits it fails. A run that writes to the grading files fails, and the whole result
is refused, as is one after which an npmrc sets `node-options`. Same runner and isolation as the bench.

## Adding coverage

New workflow or new guarantee → add a scenario/responder to `evals/sim.mjs`,
register it in `CASES` with its quality extractor, and pin any new verdict
semantics in `tests/eval-gate.test.mjs`. A workflow deleted on purpose must
drop its case in the same PR — the gate fails on a case whose workflow is
missing at HEAD.
