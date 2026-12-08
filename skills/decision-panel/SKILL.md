---
name: decision-panel
description: Decides an open design question and writes the design document; it builds nothing. Generates N independent design approaches, scores them with a judge panel, synthesizes the winner - for architecture or design decisions where the solution space is wide and a wrong pick is expensive (system design, data model, API shape, major refactor strategy). Pass the design brief as args.
argument-hint: "[design brief: problem + constraints + context | {dir, brief, panel:'wide'}]"
---

# /forge:decision-panel — independent designs → judged → synthesized

It decides and writes a design document. It builds nothing.

Fire the `decision-panel` workflow: independent designers with different priors beat one
design iterated (iteration anchors on the first idea). Default is the **lean** panel
(3 designers + 1 judge-synthesizer); `panel: "wide"` runs 4 designers + 3 voting judges +
a separate synthesis — reserve it for the most expensive decisions.

1. Resolve the plugin home once: `FORGE_HOME="${FORGE_HOME:-${CLAUDE_PLUGIN_ROOT:-$(forge-home 2>/dev/null || ls -d ~/.claude/plugins/cache/forge/forge/*/ | sort -V | tail -1)}}"`. Pass
   the target repo as `dir` (absolute) — workflows do NOT follow the shell `cd`.
2. Parse `$ARGUMENTS` into the brief (problem, constraints, context), or an object
   `{dir, brief, panel}`. If the brief may not arrive intact, write it to
   `decision-panel.input.md` in the product root first — the workflow reads it as a fallback;
   delete it after.
3. Invoke the workflow `$FORGE_HOME/workflows/decision-panel.js` with
   `args: {dir: "<abs product root>", brief: "<parsed>", panel: "<lean|wide>"}`.
   Claude Code: the Workflow tool, that file as `scriptPath`. Any other host: write the args
   to a JSON file and run `node "$FORGE_HOME/bin/forge-run.mjs" decision-panel --args-file <file>`
   — same script, same result object (`$FORGE_HOME/docs/HOSTS.md`).
4. Relay the synthesized recommendation with the runner-up trade-offs, so the choice and
   its cost are both visible.

**Next →** record the decision in an ADR, then `/forge:feature` (or `/forge:build`) to
implement it.
