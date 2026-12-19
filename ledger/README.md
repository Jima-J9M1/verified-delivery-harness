# ledger/

One JSONL file per product (`{product}.jsonl`), one row per stage run — see
`src/stageLoop/ledger.ts` for the exact schema (product, stage, harness, model, tokens, cost,
time, outcome, commit) and `DESIGN.md`/`RESULTS.md` for how it's used.

The Copperline file is a synthetic paid test from 19 December. The draft failed compilation before the examiner ran. Halden Trail used a hand-validated policy.

## Larkspur Pantry

The [graded run export](product-9db66cdf.jsonl) contains four packaging and gate records. See the [run report](../audit/LARKSPUR-RUN.md) for limitations.
