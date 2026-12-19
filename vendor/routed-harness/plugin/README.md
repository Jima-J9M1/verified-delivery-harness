# Router decision logic (naive vs optimized)

Pure TypeScript, no Pi needed, no API calls. Node 25 runs the `.ts` files directly.

```
./compare.sh                                       # both routers, summary
ROUTER=optimized node --test "test/*.test.ts"      # one router
```

| File | Role |
|---|---|
| `src/types.ts` | State, Suggestion, Decision |
| `src/prices.ts` | Example pool and prices (Pi 1.8.0 catalog, 2026-12-08) |
| `src/estimator.ts` | stay / switch / effort cost, payback, billed vs estimate |
| `src/policy.ts` | Floors by path, guard, step-up and step-down settings (version 0.1.0) |
| `src/engine-rules.ts` | Engine 1: rules, no LLM; suggests only |
| `src/router-naive.ts` | Does what the engine says |
| `src/router-optimized.ts` | Engine → floors → guard → price → act (effort first) |
| `src/billing.ts` | 402 → billing, not a task failure; credit reservation |
| `test/router.test.ts` | Scenarios S1–S10 and findings F2–F6 as tests |

Result on 2026-12-08: **naive 15/21 tests pass (6 fail), optimized 21/21 pass.**

Not yet done: Pi integration (`index.ts` hooks), engine 2, sub-task tool, traces to JSONL, `/route`, the receipt, `/route off`, `policy.yaml`.
