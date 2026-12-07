# Harness bench decisions

Written by `evals/bench.mjs --log`. Read by `/forge:retro` before it proposes: a rejected or unproven change is not proposed again without new evidence.

| Date | Change | Verdict | Dev passes | Holdout passes | Cost | Model x trials | Reason |
|---|---|---|---|---|---|---|---|
| 2026-12-07 | proof run: deliberately worse status skill (recreates PROGRESS.md, always recommends ship) | unproven | 1/1 -> 1/1 | 1/2 -> 1/2 | $0.017 -> $0.015 | haiku x 1 | no reproducible pass change and cost within noise — unproven, not better |
