# <Product name>

<!-- Template: copied into each product by /forge:kickoff, then FILLED with real values.
     Delete every placeholder and this comment. Keep the whole file under ~120 lines;
     apply the pruning test to every line: "would removing this cause mistakes?" -->

<One sentence: what this product is.> Spec: `docs/SPEC.md` (intent, scope,
done-criteria, features F#). State is derived, never kept in a file: `feat(F#)` commits and
open PRs (`/forge:status`). Decisions: `docs/adr/`.

Team standards: <link or path to the team playbook, or "none">. Branching, commits, PR text,
review and CI follow this file and that playbook; the forge harness defers to them.

## Session start

1. If forge is installed: `/forge:status` (Codex `$forge-status`, OpenCode `/forge-status`).
   Then read "Next session should" in the open PR's body.
2. Run the smoke test: `<command>` — green before new work starts.
3. One feature per session unless features are trivially small.

## Commands

```
<pkg> install          # deps
<pkg> run dev          # dev server → http://localhost:<port>
<pkg> test             # full suite — the merge gate runs it; a feature runs its own tests
<pkg> run typecheck    # <or note: covered by build>
<pkg> run lint
<pkg> run build        # production build
<deploy command>       # deploy (target: <where>)
```

## Stack

<framework> · <db + ORM> · <auth> · <hosting> · <test runners>. Versions: the manifest.
Rationale: `docs/adr/001-stack.md`.

## Conventions (only the ones that differ from framework defaults)

- A commit that completes a spec feature starts `feat(F#):`; a PR delivering several lists them
  all, `feat(F1,F3): ...`. Where commit conventions forbid that, a `Forge-Feature: F3` trailer
  (`Forge-Revert: F2` to cancel) does the same. Lost an ID?
  `git commit --allow-empty -m "feat(F3): landed in <sha>"`.
  A GitHub revert PR merged with squash: put `revert(F3): ...` in the squash message.

- <e.g. server components by default; "use client" only for interactivity>
- <e.g. DB access only through src/db/queries/ — never raw client in routes>
- <e.g. all times UTC in DB, localized at render>

## Quality gates (from Forge)

- Never weaken a test to pass it. Evidence before "done" claims.
- A feature's gate: typecheck + lint + the tests covering its diff. The full suite is the merge gate.
- A feature PR gets a fresh-context review first; high-risk changes also get a security
  pass; a build gets its review over everything at the end.
- **Test budget.** New test cases per feature: high risk ≤ 8, normal ≤ 4, low risk 1.
  Suite time: fast suite ≤ <60 s>, full suite incl. e2e ≤ <5 min>. Over budget: merge or
  prune tests that prove the same thing before adding more.
- **CI in two levels.** Feature branches: typecheck, lint, fast suite, with a hard timeout.
  main: full suite + e2e.
- **Avoid fixed ports where the stack allows it.** Dev, preview and e2e servers read `PORT`;
  without it they take a free port. Fixed ports turn parallel runs into false red tests.
- The code is the truth for how; `docs/SPEC.md` changes only when what the user gets changes.
- Two failed attempts → escalate, don't grind.

## Gotchas

<Traps discovered while building — the section that saves future sessions. Prune
ruthlessly; stale gotchas are worse than none.>
