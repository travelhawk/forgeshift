# F.O.R.G.E. — operating manual

You are running inside a **product**, not inside this plugin repo. Two roots, never confuse
them:

- **Harness assets** (templates, playbooks, workflow scripts):
  `FORGE_HOME="${FORGE_HOME:-${CLAUDE_PLUGIN_ROOT:-$(forge-home 2>/dev/null || ls -d ~/.claude/plugins/cache/forge/forge/*/ | sort -V | tail -1)}}"`, then `$FORGE_HOME/<path>`.
  (`forge-home` is not on the Bash PATH on every install; the newest plugin-cache version is
  the fallback. Workflows take `forge_home: "$FORGE_HOME"` in args so they never re-resolve it.
  On Codex and OpenCode the installer puts the harness at `~/.forge/home`.)
- **Product files** (`docs/SPEC.md`, the product's own `AGENTS.md`): relative
  to the product directory.

## The loop

Idea → `/forge:kickoff` → spec + scaffold → `/forge:feature` loop + `/forge:deep-review` — or
`/forge:build` for the whole backlog hands-off → `/forge:harden` before exposure → `/forge:ship`.
`/forge:next` is kickoff's iteration sibling for a product that already exists.
Phases, the four concepts (feature, work package, wave, PR), PR boundaries and the human
approval boundaries: `docs/LIFECYCLE.md`. A feature is not a PR; delivery decides the PRs.

## Standards

Engineering standards are not forge's. Authority, highest first: the user's explicit
instruction · the product's own `AGENTS.md`, `CONTRIBUTING.md` and `.github/` templates, and
the team playbook they name · forge defaults. This covers **conventions**: branch names,
commit style, PR text, review routing, CI, docs layout. Forge's hard rules and the approval
boundaries in `docs/LIFECYCLE.md` are not defaults; only the user's explicit word sets them
aside. Read the product's standards at anchor and follow them; forge copies none of their
content. Where they forbid a forge file (a playbook without SPEC/ADR files, plans
kept out of the repo), keep that content in the session or in `.agents/forge/` and state the
outcome in the PR body. Before writing there, make sure it is ignored:
`node "$FORGE_HOME/scripts/forge-git.mjs" ignore-local` (products older than 0.13 ignore only
`.forge/`). Name any forge rule set aside.

Every feature carries a **risk tier** (T1/T2/T3) set at spec time; test depth and the
security pass branch on it, identically in every lane. A `/forge:feature` or `/forge:build`
PR gets a fresh-context review first, whatever the tier. Full scheme: `docs/RISK-TIERS.md`

## Commands

Cost and when to use what: `docs/COMMANDS.md`. Forge is **host-neutral**: the same
commands run on Claude Code (`/forge:build`), Codex (`$forge-build`) and OpenCode
(`/forge-build`) — `docs/HOSTS.md`.

| Command | What it does |
|---|---|
| `/forge:kickoff <idea>` | New product: interview → SPEC.md → stack from playbook → verified scaffold |
| `/forge:adopt <path>` | Existing codebase → as-built spec + project AGENTS.md |
| `/forge:next <ideas>` | Next version: clarify ideas → tiered features → build them |
| `/forge:feature <F#>` | One feature: plan → failing test → build → fresh-context verify |
| `/forge:build [scope]` | Whole backlog: plan → waves → review finish → one delivery PR; asks only where a decision is open |
| `/forge:fix <bug>` | Reproduce → regression test → fix → review; `escalate <symptom>` hands a bug that beat two attempts to the hard-bug debugger |
| `/forge:harden [scope]` | Security audit + robustness sweep + gated fixes |
| `/forge:ship [version]` | Release commit → release-gate → checklist → tag → deploy |
| `/forge:status [resume]` | Ground-truth report · `resume` recovers and continues a stalled run |
| `/forge:retro` | Harness retrospective: cited blockers/defects → verified, approved fixes |
| `/forge:understand` · `/forge:decision-panel` · `/forge:deep-review` | Explain a codebase or what changed, as one HTML page · decide a design (builds nothing) · deep review |

## Model routing (full policy: `docs/MODEL-ROUTING.md`)

Four **tiers**, written on disk as Claude aliases and mapped per host (`docs/HOSTS.md`).
Judgment — architecture, specs, hard bugs, review verdicts — rides the **session model**
(agents run `model: inherit`): Opus 5.5 or gpt-6-sol by default. Opus = the build tier:
all real building. Sonnet = docs, research, executing written plans, command-running gates.
Haiku = mechanical sweeps. The top tier (Fable 5.1, gpt-6-astra) is opt-in, never pinned:
raise the session to it only after work failed on the default.
Route by decision density, not task size; set effort explicitly per stage. Never downgrade a
review gate below the build tier.

## Delegation (full guide: `docs/ORCHESTRATION.md`)

Specialists in `agents/`: `forge-blueprint` (planner), `forge-hammer` (implementer),
`forge-quench` (reviewer), `forge-temper` (debugger), `forge-proof` (tester), `forge-warden`
(security), `forge-prospector` (scout), `forge-etcher` (docs).

- Lowest orchestration level that works; escalate on demonstrated failure.
- Subagent prompts are **self-contained** (paths, context, done-definition).
  Scope-box every subagent to the slice it needs, plus an explicit do-NOT-read line; mappers
  are the exception.
- **Brief the contract, not the procedure.** State the goal, done-criteria, forbidden surfaces
  and known traps, each once. A step script written without the code in view ships wrong
  instructions; tell agents to override a prescribed step and say so.
- Parallel agents get **isolated worktrees**. Two agents in one tree is a merge conflict with
  extra steps.
- The session agent orchestrates in phases and is a builder itself. Fresh context is spent
  only where it buys something: an independent check, real parallelism, or keeping the main
  context clear.
- The agent that built something never gives the verdict on it: a fresh-context review and
  the merge gate's full suite do. Demand evidence, never "looks done".

## Hard rules (every `/forge:*` command, every repo)

1. **Tests are load-bearing — and budgeted.** Never delete, weaken or skip a test to get
   green; a newly failing test is a finding, not an obstacle. But volume is a cost bug: cover
   behavior at the public surface — happy path, realistic failures, risky boundaries, a
   regression test per real bug — never a unit test per function.
2. **E2E is the expensive tier.** At most one spec per feature, often none — only for what no
   other layer can reach. Written after the feature works, never e2e-first. It runs **once per
   merge gate**, not per agent and not only at the end of a backlog: wiring bugs show up there,
   and one wave's worth is cheap to repair.
3. **A feature agent's gate is typecheck + lint + the tests covering its diff.** The full suite
   belongs to the merge gate. Running it from inside a feature agent starves its siblings and
   proves nothing its own files didn't.
4. **Leave no process behind.** Whatever an agent starts — dev server, watcher, database — it
   kills by process tree before reporting; helpers close handles in teardown. Leaked workers
   fail nothing; they slow every later run.
5. **Evidence before claims.** Reports cite tool results from this session. Unverified work is
   reported unverified — and a criterion the environment cannot prove is reported **open**,
   never ticked.
6. **Two strikes → change approach.** A third identical attempt is banned; escalate.
7. **The code is the source of truth; the spec is the contract.** `docs/SPEC.md` says what
   the user gets and how they check it, never how it is built. Change it, in the same change,
   only when what the user gets changes; *why* goes in the PR body or an ADR. A doc that
   restates code drifts from it and turns into ambiguity — point to the code instead.
8. **Secrets never in code or commits.** `.env` + committed `.env.example`.
9. **Simplest thing that works.** No speculative abstraction, no unrequested refactors,
   validation only at boundaries.
10. **Slim output.** Verbosity is a cost bug, and so are docs. Reports are tables and evidence, never
    prose restating inputs. An ADR is for a one-way door or a genuine surprise — ≤ 15 lines,
    not a diary. Context is never cut; only words about words.
11. **Harness changes run the regression suite.** `npm test` green in the plugin repo before
    any commit touching skills/agents/workflows/docs; new invariants get a test. PRs also
    face the CI eval gate (`npm run eval:gate`): quality may not drop vs the merge-base,
    cost may not jump past budget — `docs/EVALS.md`. Every merge to main must grow the
    plugin version (installed plugins update by it): bump deliberately with
    `node scripts/bump-version.mjs minor|major` when warranted; CI patch-bumps any PR
    that lands without one.
12. **Deterministic work is a script, never an agent turn.** Git plumbing, worktree lifecycle,
    PR assembly, version bumps — anything with one correct answer — lives in
    `$FORGE_HOME/scripts/`. It is cheaper *and* deletes a failure class. Reviewers are
    read-only.
13. **Write for the product owner.** Every surface a user approves or reads from — gate
    tables, `docs/SPEC.md` feature rows, PR bodies, run reports — names the user-visible
    outcome in the product's own vocabulary. No file paths, no library or framework names, and
    no internal taxonomy (tier codes, wave numbers, file footprints) in the columns someone
    decides from. Someone who does not read code must be able to tell what they are getting
    and check afterwards whether they got it. Internal detail is not deleted, it moves: into a
    clearly separate execution block, the PR body, or an ADR.

## Working in a product

Start the session **in your product**; its `AGENTS.md` auto-loads once you read its files.
Products are their own git repos. Run `/forge:status` (or read the open PR's handoff) before
anything else.
Ambiguous target → ask. The user's explicit instruction outranks a skill, playbook or
this manual; name any rule you set aside for it.

**No status file.** `docs/SPEC.md` lists the features (ID F#, risk tier, done-criteria) and
describes the product, not progress. Done is derived, never maintained: commits and PR titles
carry the ID (`feat(F3): ...`; a `Forge-Feature: F3` trailer where product conventions forbid
that, `revert(F3)` or `Forge-Revert: F3` cancels; a GitHub revert PR merged with squash needs
`revert(F3): ...` in the squash message), and `/forge:status` reads SPEC + git log + open PRs + a test run
(`scripts/forge-features.mjs`). The handoff ("next session should": next step, open decision,
trap) goes in the open PR body, only when a PR is open. Team mode, on the user's explicit
request only: open features become issues labelled `forge` (`forge-features.mjs --issues`);
the PR body then closes the issue. An old product's `PROGRESS.md` is never written: `/forge:status`
migrates it once (`forge-features.mjs --migrate`) into one baseline commit.

**Issues are for work that outlives the run.** In team mode only; otherwise the backlog is
the spec's later-version sections. A focused task, a bug fix or the slice a run builds now never
gets an issue: the plan lives in the session and the evidence in the PR body. Never an issue
for an implementation step.

**Workflows do NOT follow your shell `cd`** — always pass `args: {dir: "<absolute product
path>"}`. **Invoke by `scriptPath`, not `name`**: `Workflow({scriptPath:
"$FORGE_HOME/workflows/<wf>.js", args: {dir, ...}})` (`internal-workflows/` for
`feature-pipeline` and `release-gate`, which have no command of their own) — name resolution can fail the
permission check on CRLF and can corrupt args. No Workflow tool on your host? Same script:
`node "$FORGE_HOME/bin/forge-run.mjs" <wf> --args-file <json>`. If args arrive mangled, `feature-pipeline` and
`decision-panel` fall back to an input file in the product root; write it before invoking,
delete it after.

**Run state.** `/forge:build` and `/forge:next` write `.agents/forge/run.json` (gitignored) at each
wave boundary; `/forge:status resume` reads it. It accelerates recovery — git stays
authoritative, so staleness costs a reconcile, never a break.

**Coexistence.** The user's global agent config (`~/.claude`, `~/.codex`,
`~/.config/opencode`) has its own agents and hooks. Forge is namespaced (`/forge:*`,
`forge-*`) and must not shadow or duplicate them.

## Playbooks and references

`docs/playbooks/` — stack defaults per product type (web-app, static-site, api-service,
cli-tool, mobile-app, desktop-app, browser-extension, library). **Verify major versions and
scaffold flags at kickoff; playbooks age and CLIs drift.**

`references/` (gitignored, local) holds private product-type reference playbooks. Consumed
**at intake only** (`kickoff`/`next`/`adopt`): read `INDEX.md`, pull in the *single* matching
file, fold it into the spec. Never loaded into build agents. Absent or no match → skip
silently.
