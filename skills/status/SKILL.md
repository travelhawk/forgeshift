---
name: status
description: Project state report and session handoff - derives state fresh from docs/SPEC.md, git log, open PRs and a test run, reports what is landed/in-flight/next with evidence, and puts the handoff in the open PR body. Writes no status file. `/forge:status resume` also recovers a stalled /forge:build or /forge:next run from .agents/forge/run.json and continues it. Use at session end, after milestones, when resuming after a break, or after a run died mid-way.
argument-hint: "[optional: 'handoff' to write the handoff into the open PR body | 'resume' to recover and continue a stalled run]"
---

# /forge:status — Ground truth, then handoff

State is derived fresh every time, never maintained. This skill writes no status file.

## 1. Derive state from reality (not from memory)

- `git status` + `git log --oneline -15`: any uncommitted work? What actually landed?
- `node "$FORGE_HOME/scripts/forge-features.mjs"` (`FORGE_HOME` resolved as in §4 step 1): each `docs/SPEC.md` feature as landed (a
  `feat(F#)` commit in effect on the default branch, with its SHA) or open, with its spec section.
  A first line `LEGACY:` comes before anything else: show the user `--migrate --dry-run`, then
  run `--migrate` (on `ASK`, ask which features are done and pass them, e.g. `--migrate F1,F2`).
  The baseline commit counts once it is on the default branch: push it or merge it in a PR.
- `gh pr list --state open` (remote + `gh auth` present): what is in flight. Team mode: also
  `gh issue list --label forge`.
- Run the test suite: current green/red state, with names of failures. A landed feature whose
  tests are red is reported as broken, not done.
- An old product's `PROGRESS.md`: read it once as legacy input (tiers, notes), never write it;
  offer to remove it.
- A feature that looks built (code and tests are there) but reads open lost its ID on the way
  in. Suggest the repair, never run it unasked: `git commit --allow-empty -m "feat(F3): landed in <sha>"`.

## 2. Report

Short and grounded — every claim traceable to a command output from step 1:

- **Landed**: features with their commit.
- **In flight**: exact state, what's blocking, where the work lives (branch/PR).
- **Health**: tests green/red, known issues, accepted risks.
- **Next**: the 1-3 most valuable next moves, with a recommendation.

## 3. Handoff (at session end, or when asked)

Only when a PR is open: add or replace a **Next session should** section in its body (`gh pr
edit --body-file`): 2-4 lines a fresh session can act on without reading this conversation —
the concrete next step, any open decision with its options, any trap discovered ("don't touch
X until Y"). No open PR → the report is the handoff; nothing is written. If the session
surfaced durable project facts that belong in the project's AGENTS.md (a new command, a new
convention), add them there — tersely, and prune anything now stale while you're in the file.

Close the report with an explicit **Next →** line naming the single most valuable next
command (the same move as the handoff) — matched to the health verdict, never `/forge:ship`
while tests are red.

## 4. Resume a stalled run (`resume`)

Recover a `/forge:build` / `/forge:next` run that stopped mid-way (rate limit, crash, closed
session) without re-planning or branch archaeology. **Git is ground truth;
`.agents/forge/run.json` is the map that makes reading it fast.** A missing or stale map
never blocks recovery.

**Only the user starts a resume.** Steps 1–4 below run only when the user's own message
asked for it (`/forge:status resume`); they replace §1–3, so no handoff is written.
Reached any other way (the model chose this skill, another skill or an agent message asked),
stay read-only: read run.json, add its recorded `next` to the §2 report marked unverified,
and name `/forge:status resume` as **Next →**. No checkout, no run.json rewrite, no worktree
removal.

1. **Locate.** Establish the target product and cd into it (`$ARGUMENTS` may name it;
   ambiguous → ask). Resolve `FORGE_HOME="${FORGE_HOME:-${CLAUDE_PLUGIN_ROOT:-$(forge-home 2>/dev/null || ls -d ~/.claude/plugins/cache/forge/forge/*/ | sort -V | tail -1)}}"`.
   Read `.agents/forge/run.json` if present (a run from an older forge left it in
   `.forge/run.json`: read that instead): `baseline_sha`, `integration_mode`,
   `integration_branch`, the wave plan, each feature's last-known status.
2. **Reconcile against reality** (never trust run.json alone). Check out the recorded
   `integration_branch` (default: the newest `forge/*`), then
   `git log --oneline <baseline_sha>..HEAD`; `git branch --list 'forge/*' 'feature/*' 'fix/*'`
   + `git worktree list`; `gh pr list --state open` (remote + `gh auth` present); the suite
   on HEAD vs. the recorded known-red set. Per feature the TRUE status: **integrated** (its
   merge is in effect on the integration branch; a reverted one is **failed**) ·
   **delivered** (in an open delivery PR whose required checks are green: awaiting the user's
   merge; red or pending checks mean `/forge:build` §5d step 3 and the report are still to
   run) · **built** (branch has commits, not integrated) · **failed** (recorded fail,
   reverted, or branch missing) · **not-started**. Whether a merge is in effect is read by a
   script, never by matching commit subjects:
   `node "$FORGE_HOME/scripts/forge-git.mjs" merge-state <feature-branch> <baseline_sha>` on
   the integration branch prints `STATE=integrated|reverted|absent`; it follows the whole
   revert chain, so a revert of a revert reads as integrated again. Correct `run.json`
   wherever it disagrees with git.
3. **Report**: feature → tier → true status → branch / PR → evidence; stale worktrees
   (`git worktree prune` drops records whose folder is gone; remove a leftover folder with
   `git worktree remove <path>`, never `--force`, and only when `git -C <path> status
   --porcelain` is empty: uncommitted work is reported, never removed); NEW suite failures vs.
   baseline (a stop condition). Then **the one next action, stated exactly**, e.g. "resume
   at wave 3 (F7–F9 not started)" or "run complete — nothing to resume".
4. **Continue** (user-typed resume only, see above; that is the go-ahead, so do not re-ask).
   Stop and ask only at a stop condition: NEW suite failures, a one-way door, a twice-failed
   feature. Older runs recorded `integration_mode` `auto-integrate` or
   `review-PRs`: rewrite them in run.json to `branch` plus a new `forge/<slug>` cut from the
   fetched default branch (`origin/<default>`), report their old open per-feature PRs as
   "awaiting your merge" and never merge them. A run whose PRs are all open with green checks
   is **delivered**: report that, not "nothing to resume". Then:
   - Remaining features → hand back to `/forge:build` for exactly those, reusing the recorded
     `baseline_sha`, `integration_mode` and `integration_branch` (no re-planning, no second
     gate, no new integration branch).
   - Only the finish left → run the `deep-review` finish (`/forge:build` §5), with the T1 paths
     and every feature's `surfaces` from run.json as its priority, then deliver (§5d).
   - A twice-failed feature → `/forge:fix escalate`, never a third identical attempt.
