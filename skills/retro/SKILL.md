---
name: retro
description: Harness retrospective - blockers and observed defects only, each traced to a citation and verified against the harness text before it becomes a change. Use after a run that broke, stalled, or produced a wrong result.
argument-hint: "[what broke, with the error or commit if you have it]"
---

# /forge:retro — the harness changes only where a run proved it wrong

User's observation, if any: "$ARGUMENTS"

A retro repairs **damage that already happened**. It is not a wishlist, not a design session,
and not a place for improvements that merely sound sensible. Every change that leaves this
skill carries a citation and a verification. Nothing else ships.

## 1. Admissibility — what a retro may change

Two inputs are admissible, and only these:

- **Blocker** — a run stopped or had to be rescued: a command failed, an agent looped past two
  strikes, a gate could not be satisfied, a worktree or merge broke, a session was restarted,
  work was reverted, the harness was hot-fixed mid-build to keep going.
- **Defect** — the harness produced a wrong result: an instruction that misfired, two rules
  that contradict each other, a claim reported done that was not verified, output the user had
  to correct by hand more than once.

Inadmissible, however reasonable it sounds:

| Not admissible | Where it belongs instead |
|---|---|
| A new capability, command, agent or stage | `/forge:next` on the harness repo |
| Taste or ergonomics with no failure behind it | `/forge:next`, or nowhere |
| A fix an agent (including this one) recommended, that no run exercised | dropped |
| "Best practice says", "we should probably", "it would be cleaner if" | dropped |

The owner may still want one: legitimate, but a different lane. Record it as **routed, not
applied**; never smuggle it in because it is small.

## 2. Collect evidence — a citation, or the item dies here

Sweep in this order and stop when each candidate has a locator:

1. **The user's observation** — highest signal, but ask for the artifact, not the opinion.
2. **This session's tool results** — failing commands, agent reports, per-agent `duration_ms`.
3. **`.agents/forge/run.json` stage marks and PR bodies** — repeated manual steps,
   escalations, reverted work.
4. **Harness `git log` since the last retro** — mid-build hot-fixes mark where the design was
   wrong; a revert is the strongest evidence there is.
5. **Failed CI runs and gate output.**

Evidence is something a third party can re-open on their own:

- the exact error string **plus** the command that produced it,
- a commit SHA (hot-fix, revert, manual repair),
- a PR body or commit line,
- a measured number — `duration_ms`, stage wall-clock, suite runtime,
- a quote of the harness instruction that misfired.

**Measure, don't recall.** Get the numbers, group them **parallelism-aware** (a wave costs its
slowest member, not the sum), split building vs. reviewing vs. fixing vs. gates.

Record everything in one ledger before proposing anything:

| # | Symptom | Evidence (locator) | Occurrences (n=) | Class | Admitted |
|---|---|---|---|---|---|

One occurrence is admissible but ranks below anything recurring. Ask at most **2–3 batched
questions**, each asking for an artifact: which command failed, paste the error, which commit
fixed it by hand.

## 3. Verify each candidate — the gate, not a formality

Never go symptom → change. For every admitted item, all five steps, in order:

1. **Locate the cause in the harness text.** Name the file and line whose wording produced the
   behaviour. No locator means the cause may not be the harness at all — product code, model
   variance, network, a one-off. Say so and drop it.
2. **Check the rule does not already exist.** `grep` the harness for it. If it exists and was
   ignored, the defect is placement or wording — a rule nobody reads at the moment they need
   it. Fix that. Never add a second copy of a rule that is already there.
3. **Prove the change would have prevented this failure.** An agent handed only the new
   wording, would it have done the other thing? "Probably, if it reads carefully" is a failed
   proof. The §5 bench then runs it for real.
4. **Check the blast radius.** `grep` the touched files for the phrases `tests/harness.test.mjs`
   pins, and for other skills that quote them.
5. **State the falsifier.** Name what would show the fix did not work, observable in the next
   run. An item with no "did it work" signal is a wish wearing evidence.

Items failing step 1 or 3 are reported as **unverified — not applied**, naming what evidence
would settle it. They are not proposed and not committed.

## 4. Propose (max 5, ranked by measured pain)

**The harness checkout.** Every edit and every bench run happens in a git checkout of the
harness, never in a bare install:

```bash
FORGE_HOME="${FORGE_HOME:-${CLAUDE_PLUGIN_ROOT:-$(forge-home 2>/dev/null || ls -d ~/.claude/plugins/cache/forge/forge/*/ | sort -V | tail -1)}}"
```

If `git -C "$FORGE_HOME" rev-parse --show-toplevel` prints `$FORGE_HOME`, that is the checkout.
Otherwise it is a marketplace-cache install with no repo: clone the `repository` URL from
`$FORGE_HOME/.claude-plugin/plugin.json` into the scratchpad; the clone is the checkout. `cd`
into the checkout; paths below are relative to it.

Read the local decisions log first, `${FORGE_BENCH_LOG:-~/.forge/bench-decisions.md}` (outside
git, never published): a change logged `reject` or `unproven` is not proposed again without
new evidence. Adopted changes are in `git log`.

| Friction | Fix layer |
|---|---|
| Permission prompt for a routine safe command | `settings.json` allowlist |
| Agent output needed the same correction twice | that agent's `.md` |
| A skill step was ambiguous or wrong in practice | that `SKILL.md` |
| Stack default aged, scaffold command drifted | the playbook (+ new as-of date) |
| Model too big/small for a stage | workflow `model:`/`effort:` or agent frontmatter |
| A rule everyone kept re-explaining | `AGENTS.md` (and something stale comes OUT) |

Per drafted change, in order, before the user sees it:

1. **Generalize.** The harness is product-agnostic; the evidence never is. Name the mechanism,
   not the instance ("leaked test workers starve later waves", not "kill orphaned vitest
   workers"). A trap specific to one stack belongs in that **playbook**, one specific to a
   single product in **that product's** `AGENTS.md`: would it still be true for a CLI tool in
   Rust? Grep the touched files for the product's name, framework, libraries and domain words.
   Keep the *number* that made the case.
2. **Fresh-context review.** You wrote the proposal, so you cannot judge it. Spawn
   `forge-quench` with **only** the cited evidence (error, transcript excerpt, commit), the
   harness text before and the proposed diff, never your reasoning or the ledger, plus this
   checklist and verdict format in the prompt:
   - Does the change fix the cited friction at its cause?
   - Is it general, or overfit to this one run?
   - Is it the smallest change that works? Does it delete or weaken anything still needed?
   - Is the friction harness-caused at all? If not, the right answer is no change.
   - Does it conflict with another harness rule?
   - Answer `approve`, `revise` or `reject`, with concrete fixes; a corrected diff is welcome.

   On `revise`, apply the fixes once and have it re-check once: **max 2 rounds**. Anything not
   `approve` by then is dropped and logged as a reviewer reject in
   `${FORGE_BENCH_LOG:-~/.forge/bench-decisions.md}`, so it is not proposed again. If the file
   is new, start it with the header `evals/bench.mjs` writes
   (`| Date | Change | Verdict | Dev passes | Holdout passes | Cost | Model x trials | Reason |`
   and its `|---|` row), then append
   `| <date> | <change> | reject | - | - | - | - | reviewer: <reason> |`.
3. **Consent.** Present each approved change: **evidence locator → verified cause → the exact
   change (the reviewed diff) → expected effect → falsifier.** The user approves or rejects
   each. A proposal presented without its locator is not ready to be approved.

## 5. Prove it — one change at a time, old harness vs new

An approved change replaces the old harness only if it measurably wins on real runs; the bench
is the hard gate. Needs Claude Code; on another host every change is **unproven**. Per change
the reviewer and the user approved, in order:

1. **Edit this ONE change** in the checkout, starting from a clean tree (`git status --porcelain`
   empty; otherwise stop and ask), and leave it uncommitted. **Cut prose, never contracts**:
   `tests/harness.test.mjs` pins exact phrases; a broken pin means restore the phrase, never
   relax the regex or delete the test (hard rule 1). A regex with a literal space does not
   match across a newline.
2. **Add a case**: the cited friction as `evals/bench/dev/<id>.json` (format: `docs/EVALS.md`),
   failing on the old harness for the cited reason. Existing cases are not edited. The repo is
   public: no product names, no secrets.
3. **Never read or edit `evals/bench/holdout/`** or a private holdout dir. The bench refuses a
   candidate that edits it; not reading it rests on you alone.
4. **Bench** in the background, it takes minutes:
   `node evals/bench.mjs --base HEAD --log "<change>"`; add `--trials 3` when the claim is
   "cheaper" (cost needs three trials).
5. **The verdict decides, not you.** Suite green before any commit (hard rule 11).
   - `adopt` → commit change + case, evidence and bench table in the message ("retro: allow
     pnpm create — kickoff prompted 3x during recipes build"). The commit is the public record.
   - `reject` or `unproven` → revert the harness edit and move the case to
     `~/.forge/bench-rejected/`: nothing is committed, the local log keeps the numbers. Report
     it unproven, never better.
   - `error` → nothing committed; fix the setup, at most two re-runs.

## 6. Apply to this machine

Checkout is `$FORGE_HOME`: the adopted commits are live. **A marketplace-cache install** gets
only the diff of each adopted commit, never whole files:
`git -C <clone> diff <sha>^ <sha> -- . ':!evals' | (cd "$FORGE_HOME" && git apply)`. Say
plainly that the next plugin update overwrites them, which makes the §7 PR the only durable
path. Rejected and unproven changes are never applied. Unverified items get one line each in
the closing report.

## 7. Propose upstream (ask — this is the swarm loop)

Forge improves as a swarm: each user's retro fixes their own install, the good fixes flow back
as PRs, the repo owner decides what merges. **Informed consent — show before asking:**

- **Exactly what would be sent:** the exact diff of the adopted commits (`git show <sha>`
  for each: the change and its bench case) and the draft PR body, into a repo that may be
  public. The decisions log and rejected cases stay local. This is ALL that leaves the machine — never the session, never product code.
  Evidence lines can name the user's product; **offer to redact product-identifying details**.
- **Where it goes:** the upstream repo URL and its maintainer, plus anyone with repo access.
- **What gets created:** collaborators push a branch upstream; anyone else gets a fork
  `<their-login>/<repo>` created in **their own GitHub account** (server-side, free, private if
  the upstream is, and it persists until they delete it). Requires a logged-in `gh`. The
  maintainer merges or declines — sending guarantees nothing.

Then ask ONE explicit question: **"Propose these changes upstream as a PR?"** Never skip it,
never assume yes.

On yes:

1. Resolve the upstream (`git remote get-url origin` in the checkout).
2. **Base the branch on the remote, not on local state** — `git fetch origin`, then
   `git checkout -b retro/<slug> origin/<default-branch>`, and cherry-pick the adopted
   commits. On a cache install the §4 clone is that tree.
3. `npm ci && npm test` green in the PR tree before pushing (hard rule 11) — this is also where
   the git-dependent tests finally run for real. Run `npm run eval:gate` too: upstream CI
   re-runs both, and a measured regression (quality down, cost past budget — `docs/EVALS.md`)
   arrives as a red check the maintainer will not merge.
4. Push. **Rejected because you are not a collaborator? Fork, don't stop:**
   `gh repo fork <upstream> --remote=true` (idempotent), push there, and
   `gh pr create --repo <upstream> --head <your-login>:<branch>`. A private upstream can only be
   forked with read access and if "Allow forking" is enabled — say so rather than retrying.
5. `gh pr create` with the evidence per adopted change (locator → verified cause → change →
   expected effect → falsifier, bench numbers). `gh` missing or unauthenticated →
   report the manual steps, never fail silently.
6. **Never merge it.** Report the PR URL and move on.

On no: the local changes stand; note that they are local-only and, on a cache install, will not
survive a plugin update.

## 8. Close

Report four buckets, never fewer:

| Bucket | What it says |
|---|---|
| Applied | the change, its evidence locator, bench numbers, falsifier |
| Rejected | the item and the user's reason, the reviewer's reason (`reviewer: <reason>`), or the bench verdict with its numbers |
| Unverified — not applied | the symptom, what evidence would settle it; bench `unproven` lands here |
| Routed, not applied | wishes and new capabilities, sent to `/forge:next` |

Then the upstream outcome (PR URL, declined, or not applicable). A friction item that needs
real redesign rather than a tweak gets recorded and a dedicated session recommended — do not
botch it inline.

**Next →** back to product work, or a dedicated session for any redesign item recorded here.
