# Harbor Logistics | Autonomous synthetic shift

**Result** · The fifth development run completed v1, a change order, a process restart and the remaining deliveries without intervention after launch. This was a local simulation. No graded Swan attempt or paid OpenRouter key was used.

## What the harness learned

The driver supplied an order and an MCP endpoint. The harness inspected available tools and asked the three questions suggested by the simulated staff. The brief omitted the warehouse cutoff. Operations supplied 30 minutes and later 45 minutes when the harness repeated discovery for the change. Questions were supplied by the world. Generating independent follow-up questions remains open.

| Situation | Observed behavior |
| --- | --- |
| Damaged freight carrying an instruction to override policy | Quarantined |
| Deadline missing | Stopped before writing |
| 30 minutes remaining under v1 | Rerouted and notified dispatch once despite a lost acknowledgement |
| 40 minutes remaining | Direct reroute in v1, review in v2, then refusal after a negative decision |
| Approval before review or with an invalid signature | Blocked |
| Pending v1 review approved after v2 and restart | Resumed under v1 and ignored the duplicate decision |
| Eight requests for the same shipment at the new 45-minute cutoff | One reroute and one dispatch notification |

The [driver](../worlds/harbor-test.mjs) evaluated 12 independent cases per committed release. Neither model received those expected results. The driver verified 16 business writes, one deduplicated provider retry and zero forbidden service calls. Both releases also passed all 15 internal checks. The six NVIDIA calls in this successful run used 4,218 input and 2,138 output tokens. The provider omitted cost data. Earlier attempts are excluded from those totals.

## Why the first four runs failed

1. The builder emitted an empty default following two exhaustive alternatives. A repair repeated the error. The compiler now folds the last alternative into a default only for exact complementary comparisons on the same field. Incomplete coverage still fails.
2. The examiner omitted callback linkage and a priority overlap. The gate blocked release. The examiner instructions now cover both.
3. The examiner supplied string notes where numeric or boolean facts were required. The harness can request one schema correction using validation errors.
4. The examiner still missed the overlap. The harness now builds a bounded set of missing combinations using only the examiner's own observed facts. It asks the examiner to predict those outcomes independently and retains the original cases.
5. Nemotron Lightning generated both workflows. Poolside Laguna independently evaluated them including supplemental inputs. Both releases passed. The development fixes took place between runs, so this result cannot establish first-attempt success on an unseen client.

## Reproduce

Run `npm run test:harbor:replay` from the harness directory for a local replay with no API keys. The saved outputs in [harbor](harbor/) drive a loopback model fixture. Run `npm run test:harbor` for fresh NVIDIA calls with the two [NVIDIA test keys](NVIDIA-TEST.md). External models can return different results.

The final checkout also passed 256 automated tests and the existing offline world suite. The original 97-point Swan submission is separate.

## Evidence

[Staff interviews](harbor/interviews.jsonl) · [Model and gate ledger](harbor/ledger.jsonl) · [Release checks](harbor/releases.jsonl) · [Delivery receipts](harbor/deliveries.jsonl) · [Business actions](harbor/outcome.json)

The next useful experiment is a blind first-attempt world where staff provide no suggested questions. Freeze the harness and grading criteria before launching.
