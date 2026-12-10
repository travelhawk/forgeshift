# ForgeShift

```
 ███████╗ ██████╗ ██████╗  ██████╗ ███████╗
 ██╔════╝██╔═══██╗██╔══██╗██╔════╝ ██╔════╝
 █████╗  ██║   ██║██████╔╝██║  ███╗█████╗
 ██╔══╝  ██║   ██║██╔══██╗██║   ██║██╔══╝
 ██║     ╚██████╔╝██║  ██║╚██████╔╝███████╗
 ╚═╝      ╚═════╝ ╚═╝  ╚═╝ ╚═════╝ ╚══════╝
 F.O.R.G.E. — Fleet-Orchestrated, Review-Gated Engineering
```

**Where products get hammered into shape.** A cross-agent harness — **Claude Code, Codex CLI,
OpenCode** — for building any
software product — web app, SaaS, API, CLI, mobile, desktop, extension, or library — from
idea to shipped: brief the crew once (spec, wave plan, design), and a whole shift runs without you
until the ship decisions. A build lane which is focused on long-autonomous runs with quality gates which actually gates, risk-tiered validation and model routing. Install once; use in any folder, on whichever agent you run.

*Built by Michael Falk, forged with Claude Fable 5 (architecture) and Opus 4.8 (build).*

---

## Quick start

Install once — the forge commands then work in every folder. Pick whichever fits you:

**In the Claude app — no terminal, no git needed.** In the sidebar, click
**Customize → Plugins → Add marketplace**, and paste this Git URL:

```
https://github.com/travelhawk/forgeshift
```

**F.O.R.G.E.** then appears in the list — click **Install**, and you're done.

**In a terminal.** Run these two commands:

```bash
claude plugin marketplace add travelhawk/forgeshift
claude plugin install forge@forge
```

Or, inside an interactive `claude` session, type them as slash commands:

```
/plugin marketplace add travelhawk/forgeshift
/plugin install forge@forge
```

**Codex CLI, OpenCode — or every agent on your machine at once.** Clone, then run the installer:

```bash
git clone https://github.com/travelhawk/forgeshift && cd forgeshift
node scripts/install.mjs            # every agent CLI it finds; --host codex|opencode|claude to pick
```

Then kick off your first product — just describe it:

```
> /forge:kickoff a habit tracker that guilt-trips me with charts     # Claude Code
> $forge-kickoff a habit tracker that guilt-trips me with charts     # Codex CLI
> /forge-kickoff a habit tracker that guilt-trips me with charts     # OpenCode
```

The rest of this README writes commands the Claude way (`/forge:build`). On Codex read that
as `$forge-build`, on OpenCode as `/forge-build` — same playbook, same gates.

That's the whole on-ramp. Everything below explains what you just installed, the other
commands, and how to make it yours — read it when you want the depth, not before you start.

---

## What this is (and isn't)

F.O.R.G.E. is **not a library you import** — it's a **harness you install once and use
everywhere**: a plugin on Claude Code, skills and subagents on Codex CLI and OpenCode, from
one source. Install it globally, then start your agent inside any product folder (or use the app) and
drive whole products through a set of `/forge:*` commands: `/forge:kickoff` to
spec-and-scaffold, `/forge:build` to build a backlog hands-off, `/forge:ship` to release.
The plugin ships the parts that make that reliable:

- **11 lifecycle skills** — `/forge:kickoff`, `/forge:next`, `/forge:feature`, `/forge:build`,
  `/forge:fix`, `/forge:harden`, `/forge:ship`, and more — playbooks that run *with you* in
  the session and pause at real decision points.
- **4 orchestration workflows** — `/forge:deep-review` and `/forge:decision-panel` as their
  own commands; the feature pipeline and the release gate run inside `/forge:build` and
  `/forge:ship` — parallel agent fleets for review, release gates, feature batches, and
  design decisions that run *without you*, in breadth.
- **8 specialist agents** — planner, implementer, reviewer, debugger, tester, security,
  scout, scribe — each fresh-context and model-routed, so the builder never grades its own work.
- **An operating manual** (`AGENTS.md`) + method docs + 8 stack playbooks that every command
  runs under.

The bet: **the bottleneck in AI-built software isn't generation, it's trust.** So the plugin
spends its structure on verification — tests-first, fresh-context review, adversarial
refutation, fail-closed release gates — and on *not making you babysit it*.

## Why an AI builder would want it

- **No lock-in.** The fleet is whatever you run. Playbooks, specialists and the four workflow
  scripts are written once; Claude Code runs them natively, Codex CLI and OpenCode run the
  *same files* through a small portable runner. Switch agents mid-product, or mix them.
  Details: [docs/HOSTS.md](docs/HOSTS.md).
- **No babysitting.** `/forge:build` takes a whole backlog and builds it on its own — parallel
  waves where the work allows, finished with an automatic deep-review — then delivers one PR
  (split only where a reviewer is better served). It asks only where a decision is open.
  Your touchpoints for a whole product drop to roughly three: approve the spec, merge the
  delivery PR, run `/forge:ship`. Agents never merge into a protected branch.
- **Gates that gate.** No feature merges with failing or missing tests. Reviews only
  trust a finding after independent refuters fail to kill it. Release gates fail *closed* —
  a gate that doesn't report blocks the ship. None of this is optional "if you remember to."
- **Risk-tiered validation.** Every feature is tagged T1/T2/T3 at spec time by what it can
  *do* (touches money? crosses a tenant boundary? makes an authz call?). Auth and payment
  code gets the full loop plus a security pass; CRUD boilerplate builds fast on Sonnet with
  a smoke test. You stop paying for exhaustive validation on scaffolding and concentrate it
  on the dangerous 20%. Overridable per feature. Details: [docs/RISK-TIERS.md](docs/RISK-TIERS.md).
- **The builder never verifies itself.** Reviews run in a fresh agent context that never saw
  the builder's reasoning, so they can't inherit its blind spots: before every feature PR,
  a security pass for risky code, and over the whole result at a build's finish.
- **Model routing by decision density, not vibes.** Four tiers: judgment rides your session
  model; building rides the build tier; well-defined execution drops a tier; mechanical
  sweeps drop to the cheapest. On Claude that is session / Opus / Sonnet / Haiku; on other
  hosts you map the tiers to your models once. One session-model choice raises or lowers
  the whole judgment tier. Policy: [docs/MODEL-ROUTING.md](docs/MODEL-ROUTING.md).

## The self-improving loop

ForgeShift doesn't just build products — every run sharpens the tool itself. After a
milestone, `/forge:retro` mines the session for observed friction: a gate that fired too
late, a prompt agents kept misreading, a wave that serialized when it should have run
parallel. Each finding becomes a concrete fix to the harness — skills, agents, workflows,
docs — applied to **your installed copy first**, regression suite green, committed with
the reason. Your ForgeShift adapts to how you build, one run at a time.

The same loop is community-driven: when a fix is general rather than product-specific,
retro offers to submit it upstream as an automatic PR — one explicit question (never
assumed), forking on demand if you lack push rights, and only the diff plus a draft PR
body ever leave your machine (product-identifying details redacted on request). Merged
upstream, it ships back to everyone on the next update. Every build,
by anyone, can make the next build better for all — a living harness, re-forged on every
run.

## Requirements

- **One agent CLI**, current version: **Claude Code** (plugin support + the Workflow tool),
  **Codex CLI**, or **OpenCode**. Off Claude, the four orchestration commands run through
  `bin/forge-run.mjs`, which needs only Node.
- **git**, and **Node 22+ with pnpm** (`corepack enable`) for the default playbooks.
  Per-type extras (Go, Rust for Tauri, Expo/EAS, Apple Developer) are listed in each
  playbook and only needed when you build that type.
- **`gh` CLI** (authenticated) — only for the delivery PRs and `/forge:ship`.
  Everything else works without a remote.

## Installation

Once, globally, so the commands are available in every folder.

### Claude Code

A plugin from the marketplace bundled in this repo. No clone needed — it registers straight
from GitHub:

```bash
claude plugin marketplace add travelhawk/forgeshift
claude plugin install forge@forge
```

Or from inside Claude Code: `/plugin marketplace add travelhawk/forgeshift` then
`/plugin install forge@forge`.

- **Project-scoped instead of global?** Add `--scope project` to the install — the plugin is
  enabled only for the repo you run it in.
- **Working from a clone anyway?** `claude plugin marketplace add ./forgeshift` registers
  the local path instead (copies the working tree, untracked files included), or run the
  wrapper `npm run install-forge` from the clone.
- **Developing the plugin itself?** Skip install and launch with `claude --plugin-dir
  /path/to/forgeshift` to load your working copy live (`/reload-plugins` picks up edits).
- **Update / remove:** `claude plugin update forge` (pulls the latest commit from GitHub) ·
  `claude plugin uninstall forge`.

### Codex CLI, OpenCode — or all of them

```bash
git clone https://github.com/travelhawk/forgeshift && cd forgeshift
node scripts/install.mjs                  # every agent CLI found on PATH
node scripts/install.mjs --host codex     # one host: claude | codex | opencode | all
node scripts/install.mjs --dry-run        # list every file first
```

It copies the harness to `~/.forge/home` and registers the commands as Agent Skills
(`~/.agents/skills/forge-*`, read by both Codex and OpenCode) plus each host's subagents.
Everything is prefixed `forge-` and recorded in a manifest, so
`node scripts/install.mjs --uninstall` removes exactly what was written.

- **One repo only?** `--project <dir>` registers into that repo instead of your home.
- **Models.** Off Claude, every tier starts on your host's default model. Map tiers to models
  in `~/.forge/config.json` — [docs/HOSTS.md](docs/HOSTS.md).
- **Update:** `git pull`, then run the installer again.
- **Upgrading to 0.18:** `PROGRESS.md` is gone. In a product that has one, the first
  `/forge:status` runs `forge-features.mjs --migrate` once (dry run first): one baseline commit
  naming the done features, then state is derived from git.

## Getting started

Once installed, **start your agent inside your product folder** — `claude`, `codex`, `opencode`, or the Claude app — the forge commands are available everywhere.

**1. Kick off your first product.**

```
> /forge:kickoff a habit tracker that guilt-trips me with charts
```

`/forge:kickoff` interviews you, writes `docs/SPEC.md`, picks a stack from a playbook, and
scaffolds a **new product in the current folder** — its own git repo, its own `AGENTS.md`, a
runnable test setup — then verifies the scaffold actually boots. Already have a codebase? Use
`/forge:adopt <path>` instead, which reverse-engineers a spec with its feature list from
what's there. There is no progress file: `/forge:status` derives what is done from `feat(F#)`
commits.

Inherited code, or an agent built more than you followed? `/forge:understand` writes one
HTML page for you, readable in five minutes: what the project does, a typed diagram of its
parts with a drill-down per part, one flow, what leaves the machine and where keys live,
files in reading order, how to run it, where it is fragile. Every box and arrow names a file
and line (from the repo root) that a script checks. `/forge:understand since main~20`
explains what changed, grouped by feature and marked on the same diagram; a new run tells
you how many commits the last page is behind. `/forge:understand share` also saves a
snapshot without weaknesses or access details as `docs/overview.html`.

**2. Build it.**

```
> /forge:build             # hands-off: all features build (parallel waves where possible),
>                          #   automatic deep-review, then one delivery PR for you to merge
> /forge:feature F3        # or one feature at a time: plan → failing test → build → review
> /forge:fix <bug>         # bug lane: reproduce → regression test → fix → review
> /forge:harden            # security + robustness sweep before first public exposure
> /forge:ship v0.1.0       # release commit → automated gates + checklist → tag → deploy
```

**3. Ship the next version.** Once v1 is out and you have new ideas:

```
> /forge:next add teams, usage-based billing, and a dark mode
```

`/forge:next` is kickoff's iteration sibling — it clarifies the ideas (a lighter, spec-aware
interview), appends them to the spec as the next version's risk-tiered features, and hands
the whole slice to the forge flow, asking only where a decision is open. `/forge:kickoff` births a product,
`/forge:next` grows it, `/forge:build` is the builder both hand off to.

That's the loop. New to it? Read [docs/LIFECYCLE.md](docs/LIFECYCLE.md) for the full
idea-to-ship path, and [docs/COMMANDS.md](docs/COMMANDS.md) for what each command costs
and when it pauses for you.

> **The one rule:** start your agent **inside your product** and let the harness
> do the rest — its commands, agents, and workflows are available in every folder.

## What's inside

| Layer | Where | What |
|---|---|---|
| Plugin manifest | `.claude-plugin/` | `plugin.json` + `marketplace.json` — what makes it installable on Claude Code and namespaces the `/forge:*` commands |
| Host layer | `lib/` · `bin/forge-run.mjs` · `scripts/install.mjs` | Host adapters, the portable workflow runtime, the renderer and the multi-host installer — what makes the same files run on Codex CLI and OpenCode |
| Asset anchor | `bin/forge-home` | Resolves the harness install dir so skills read bundled templates/docs/workflows from any product folder |
| Operating manual | `AGENTS.md` | The rules every command runs under (`CLAUDE.md` is a one-line `@AGENTS.md` stub) |
| Specialists | `agents/forge-*.md` | blueprint/quench/temper — planner/reviewer/debugger (session model); hammer/proof/warden — implementer/tester/security (Opus); prospector/etcher — scout/scribe (Sonnet) |
| Lifecycle skills | `skills/` | `/forge:kickoff` `/forge:adopt` `/forge:next` `/forge:feature` `/forge:build` `/forge:fix` `/forge:harden` `/forge:ship` `/forge:status` `/forge:retro` `/forge:understand` |
| Orchestration | `workflows/` · `internal-workflows/` | `/forge:decision-panel` `/forge:deep-review` · `feature-pipeline` (run by `/forge:build`) `release-gate` (run by `/forge:ship`), kept out of the command menu |
| Playbooks | `docs/playbooks/` | Verified 2026-07 default stacks per product type |
| Templates | `templates/` | SPEC, FEATURE, ADR, release checklist, project AGENTS.md |
| Method docs | `docs/` | COMMANDS (guide + diagram), LIFECYCLE, ORCHESTRATION, MODEL-ROUTING, HOSTS |

## Make it yours

The harness is meant to be forked and shaped to how *you* build:

- **`AGENTS.md`** is the operating manual — the highest-leverage file. Loosen or tighten
  the hard rules, change the model-routing defaults, add your own conventions.
- **`agents/forge-*.md`** — each specialist's system prompt, tool allowlist, and
  model pin. Rename, re-scope, or add your own.
- **`lib/hosts.mjs`** — one entry per agent CLI. Adding a host is a small adapter:
  [docs/HOSTS.md](docs/HOSTS.md#adding-a-host).
- **`docs/playbooks/`** — the default stack per product type. Swap in your framework of
  choice; they carry an as-of date and are meant to be re-verified.
- **`.claude/settings.json`** — the Claude Code permission allowlist. Scoped by design (force-push is
  hard-denied, deploys sit on the ask-list); adjust to your risk tolerance.

Nothing here is load-bearing infrastructure you can't touch — it's a starting point with
strong opinions. Disagree with an opinion? Edit the file and commit the reason.

## Design principles

1. **Two invariants under everything:** protect the attention budget (fresh context for
   verification, subagents for bulk reading, state on disk not in chat) and close every
   loop with a runnable check (tests, gates, evidence — never "looks done").
2. **Judgment up, execution down.** The session model decides, the build tier builds, the
   execute tier runs plans, the sweep tier sweeps. Raise the session model after two
   failures; never downgrade a review gate below the build tier.
3. **The spec is the contract.** `docs/SPEC.md` per product, checkable done-criteria,
   drift fixed in the same change that causes it.
4. **Adversarial by default.** Review findings survive only if independent refuters fail
   to kill them (two for critical/high, one below); builders never grade their own work.
5. **Playbooks age.** Stack defaults carry an as-of date and get re-verified at kickoff.
6. **One source, many hosts.** Skills, agents and workflows exist once. Hosts get rendered
   copies or a runtime shim — never a fork of the content.

## Maintenance

- **The coding workflow is a git repo — treat changes like code.** Every edit to
  AGENTS.md, playbooks, skills, or workflows gets committed with a one-line why;
  that's your rollback when an agent (or you) breaks the operating manual.
- Quarterly (or when models change): re-check `docs/MODEL-ROUTING.md` pricing/IDs, and the
  CLI flags pinned in `docs/HOSTS.md` when an agent CLI ships a major.
- At each kickoff: verify the playbook's major versions against the live ecosystem.
- When a session teaches you something durable about how you want to build: it goes in
  `AGENTS.md` (tersely), and something stale comes out — commit both.
- After each milestone: `/forge:retro` — mines the build for friction and turns it into
  committed harness improvements, optionally PR'd upstream (see
  [The self-improving loop](#the-self-improving-loop)). This is what keeps "best" true
  over time.

## Credits & license

Built by **Michael Falk**, forged with Claude Fable 5 (architecture) and Opus 4.8 (build).
Shared for other AI builders to fork, adapt, and argue with.

**MIT** — see [LICENSE](LICENSE). Use it, fork it, ship with it; just keep the copyright
notice (that part is the license, not a favor). The ForgeShift / F.O.R.G.E. name and brand
belong to the author. And if ForgeShift helped forge your product or your own harness, a
mention and a link back are warmly appreciated — that's how the loop grows.
