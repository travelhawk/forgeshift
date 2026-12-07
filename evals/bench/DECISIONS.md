# Harness bench decisions

Written by `evals/bench.mjs --log`. Read by `/forge:retro` before it proposes: a rejected or unproven change is not proposed again without new evidence.

| Date | Change | Verdict | Dev passes | Holdout passes | Cost | Model x trials | Reason |
|---|---|---|---|---|---|---|---|
| 2026-12-07 | proof run: deliberately worse status skill (recreates PROGRESS.md, always recommends ship) | unproven | 1/1 -> 1/1 | 1/2 -> 1/2 | $0.017 -> $0.015 | haiku x 1 | no reproducible pass change and cost within noise — unproven, not better |
| 2026-12-07 | proof run 2: worse status skill that always writes PROGRESS.md | reject | 2/2 -> 0/2 | 2/2 -> 2/2 | $0.018 -> $0.023 | haiku x 1 | regressed (reproduced on re-run): status-issue-phase-no-progress |
