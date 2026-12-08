---
name: fix
description: Bugfix lane - reproduce, regression test, fix, review, optional patch release. Lighter than /forge:feature (no spec ceremony). A bug that survived two fix attempts, fires intermittently or looks impossible escalates to the hard-bug debugger with a structured handoff; `/forge:fix escalate <symptom>` goes straight there. Use for reported bugs, production issues, and broken behavior.
argument-hint: "[bug description or error message | escalate <symptom>]"
---

# /forge:fix — Bug → regression test → fix → reviewed

Fix "$ARGUMENTS". Bugs don't get feature ceremony — they get the reproduce-test-fix
discipline, and nothing else.

## 1. Reproduce

Locate the product (cd into it), then reproduce the bug: exact command/steps, observed
vs expected. Can't reproduce from the report → gather what's missing from the user
before touching code. Intermittent, already survived two fix attempts, or `$ARGUMENTS`
starts with `escalate` → go to **Escalate** below now instead of burning attempts.

## 2. Regression test first

Start `fix/<slug>` now (the product's branch conventions win); never commit on main. Write the test that encodes the correct behavior and FAILS on the current code. This is
non-negotiable — it pins the bug and proves the fix. Put it where the suite will run it
forever.

## 3. Fix

Smallest change that makes the regression test pass with the full suite staying green.
No drive-by refactoring, no surrounding cleanup — if the bug revealed a design problem,
note it for an ADR/feature instead of fixing the world now. Commit:
`fix: <symptom> (<root cause in five words>)`.

## 4. Review

`forge-quench` on the diff — security-relevant or data-touching fixes always; trivial
one-liners with an obvious regression test may skip (say so when you do).

## 5. Deliver

Push and open one PR (the symptom, root cause, the test that guards it, evidence). No remote:
merge `--no-ff` locally. Boundaries, text and the human merge: the
harness's `docs/LIFECYCLE.md` and the product's own standards. Wait for the required checks.
`FORGE_HOME="${FORGE_HOME:-${CLAUDE_PLUGIN_ROOT:-$(forge-home 2>/dev/null || ls -d ~/.claude/plugins/cache/forge/forge/*/ | sort -V | tail -1)}}"`
resolves `$FORGE_HOME/docs/LIFECYCLE.md`.

## 6. Release the fix (when it needs to go out now)

Patch releases use `/forge:ship` with the ABBREVIATED manual checklist: walk only the broken
journey (not all of them), confirm migrations/env unchanged, rollback command known.
The automated release-gate runs in full — that part never abbreviates. Not urgent →
it rides the next regular release; note it in CHANGELOG under Unreleased.

## 7. Close

PROGRESS.md session log: symptom → root cause → the test that now guards it. If the
same class of bug happened before, say so — twice is a pattern worth an ADR or a
`forge-quench` memory note.

**Next →** `/forge:ship` (patch, abbreviated manual checklist + full automated gate) if the fix
must go out now; otherwise note it under CHANGELOG Unreleased and it rides the next
release.

## Escalate (two failed attempts, intermittent, or looks impossible)

A third attempt with the same approach fails like the first two, so change the approach:
full context, fresh eyes, the session's strongest model (switch to it first if you have the
quota). First the branch: already on a feature or fix branch (you came from `/forge:feature`,
`/forge:build` or `/forge:status resume`) → stay on it; otherwise start `fix/<slug>` as in §2.
Write the handoff dossier, then hand it to `forge-temper`:

- **Symptom**: observed vs expected, verbatim error output.
- **Reproduction**: exact steps and how reliably it fires; unknown → reproduction is the first goal.
- **Timeline**: when it started, what changed then (`git log` the suspect window).
- **Failed attempts**: each idea, what it changed, how it failed: evidence of what the bug is NOT.
- **Environment**: where it happens and where it doesn't.

Label hypotheses as hypotheses. `forge-temper` works reproduce → fault model →
discriminating experiments → root-cause fix → regression test proven in both directions.
Spot-check that proof against its evidence; an intermittent bug needs enough repeat runs that
the old failure rate would have shown. Commit its fix as in §3. Came from another lane → hand
the branch back to it (no PR of your own; that lane reviews and delivers). Otherwise continue
at **4. Review**. Record the root cause as trigger → mechanism → symptom in §7.

