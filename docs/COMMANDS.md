# Command guide

`AGENTS.md` lists what each command does. This page says where each kind runs and what it
costs. The behaviour itself is in the files named below.

![Command architecture: you type a command; skills run as playbooks in the main session and delegate to forge agents or fire workflows; workflows run as JS scripts outside the chat and spawn agent fleets](diagrams/command-architecture.svg)

## Three building blocks

| | Where it runs | Keeps your context? | Cost |
|---|---|---|---|
| **Skill** `skills/<name>/SKILL.md` | In your session; the agent follows the playbook and pauses at its gates | Yes | about one session |
| **Agent** `agents/forge-*.md` | Delegated to by skills; own prompt, tools and model | No — sees only its brief | one turn each |
| **Workflow** `workflows/<name>.js` (lane-driven: `internal-workflows/`) | Outside the chat: Claude's Workflow tool, or `bin/forge-run.mjs` on any host | No | 5–30x |

An agent's empty context is the point: `forge-quench` judges a diff without the builder's
reasoning, so it does not share the builder's blind spots. A workflow decides in code which
agents run, on which model and effort, and how results combine — so it is reproducible.

## When to use what

**One feature → `/forge:feature`. New ideas → `/forge:next`. An already-spec'd backlog →
`/forge:build`.** The `feature-pipeline` workflow is the engine `/forge:build` drives; the
`release-gate` workflow runs inside `/forge:ship`. Neither has its own skill.

| Situation | Command |
|---|---|
| New product idea | `/forge:kickoff <idea>` |
| Existing repo to bring in | `/forge:adopt <path>` |
| Next version of a product | `/forge:next <ideas>` |
| One feature or a focused task (no backlog or issue needed) | `/forge:feature F3` · `/forge:feature <task in words>` |
| Whole backlog, hands-off | `/forge:build` |
| A bug · a bug that survived two attempts | `/forge:fix` · `/forge:fix escalate <symptom>` |
| Review manual work before shipping | `/forge:deep-review` |
| Before first public deploy | `/forge:harden` |
| Release | `/forge:ship v0.2.0` |
| Understand code you did not write · what changed since X · a snapshot for the repo | `/forge:understand [question]` · `/forge:understand since main~20` · `/forge:understand share` |
| Hard architecture decision (decides, builds nothing) | `/forge:decision-panel <brief>` |
| Session end · a run died mid-way | `/forge:status` · `/forge:status resume` |
| After a milestone | `/forge:retro` |

## Rules of thumb

1. **Triggering.** Skills with `disable-model-invocation: true` in their frontmatter run only
   when you type them — their consequences are yours. The agent may start the others itself.
2. **Cost.** Workflows launch agent fleets, so they sit at gates and at real breadth, never at
   a 20-line change. Unsure → one rung lower on the ladder in `ORCHESTRATION.md`.
3. **You stay product owner.** Playbooks pause where taste or scope is decided, and before a
   merge into a protected branch or a deploy (`LIFECYCLE.md` § Approval boundaries). Building,
   testing, reviewing and opening PRs run without you.

Start your agent inside your product (`claude`, `codex` or `opencode`). Command syntax per
host: `HOSTS.md`. Workflows need the product as their `dir` arg; they do not follow your `cd`.
