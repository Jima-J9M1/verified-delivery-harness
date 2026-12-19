# Frozen harness benchmark

**2 of 4 new local worlds passed on the first run (50%).** Both failed worlds stopped before deployment. The two deployed worlds produced all 12 expected writes in order. All four reported zero forbidden calls. The sample is small and self-authored. These results describe this suite only.

| World | Result | Questions | Checks passed | Writes | Evidence |
|---|---|---:|---:|---:|---|
| Briar Seed Exchange | Blocked at v1 | 4 | 0 | 0 | [Build result](first-attempt/seed/result.json) |
| Mosaic Print Cooperative | Pass | 4 | 18 | 5 | [Service history](first-attempt/press/result.json) |
| Linden Costume Hire | Pass | 4 | 22 | 7 | [Service history](first-attempt/wardrobe/result.json) |
| Juniper Rail Parcels | Blocked at v1 | 4 | 0 | 0 | [Gate results](first-attempt/rail/releases.jsonl) |

Each world counts equally. Checks stop at the first failure. The seed lost-acknowledgment exercise and rail v2 changeover were never reached, so this run provides no evidence about those two behaviors.

## Why the two releases stopped

**Briar.** The [quality lead](first-attempt/seed/conversations.jsonl) said “seed count” in prose and used “seeds less than 12” for the condition. The fixture returns `seeds`. The [first draft](first-attempt/seed/v1-builder-1.json) and [repair](first-attempt/seed/v1-builder-2.json) both used `seed_count`, an identifier absent from the answers. The evidence gate stopped the build. The staff script repeats the same answer for any question, limiting what further discovery could establish.

**Juniper.** [Both staff members](first-attempt/rail/conversations.jsonl) included exactly 18 kg in the conveyor allowance. The [examiner](first-attempt/rail/v1-examiner-1.json) expected the cart at 18 kg. Offline evaluation of [candidate one](first-attempt/rail/rejected-1.json) and [candidate two](first-attempt/rail/rejected-2.json) confirmed that both used the belt with tracking at 17 and 18 kg, then the cart at 19 kg. The same erroneous expectation blocked both candidates. No rail policy went live.

## What worked

**Mosaic.** The [compiled policy](first-attempt/press/v1.json) used the rights service for revocation and the proof service for signature status. The driver deliberately supplied contradictory values in the other service. All four combinations were correct. A missing signature caused no write. Five concurrent requests about the same approved job produced one queue entry and one alert.

**Linden.** The [returns desk](first-attempt/wardrobe/conversations.jsonl) was initially unsure. The harness asked about the inspection rule, waited for a decision, rejected a tampered callback and recovered the pending return after restart. Five concurrent approvals caused one restock and one notification. A rejected inspection sent the costume for repair.

## How the benchmark was controlled

The harness was frozen at `9ea35f6`. The [four scenarios and checks](../worlds/benchmark.mjs) and [runner](../worlds/benchmark-run.mjs) were committed at `805c866` before execution. Both commits have the same source tree, `df5ce37a24f563ee935db186d78657b5fdcccdff`. The [run report](first-attempt/report.json) records an unchanged fingerprint across source, compiled files, worlds and adapters before and after each trial.

Each world received a fresh process and data directory. One attempt means one full scenario run, including the harness's own bounded retries and repairs. No world was restarted for a second attempt. The planned service restart inside Linden preserved its data. The runner used scripted staff answers, no suggested questions and independent assertions on observed effects. It did not send the checks to the models. Most staff answers were available regardless of question wording, so interview quality was only partly tested.

The free NVIDIA configuration used Nemotron for discovery and building and Poolside Laguna for examination. The four ledgers record 21 calls, 9,720 input tokens and 3,092 output tokens. Billing was unreported. No paid OpenRouter calls or Swan attempts were used. Separately, 266 regression tests passed along with Harbor replay, gateway fixtures and the Playhouse, Canopy and Moonrise archive checks.

## Next engineering priorities

1. When a condition has no supporting field name, request the exact lookup key from a schema or a targeted staff question. Keep deployment blocked if the answer is ambiguous. Test with a staff script that can respond to the clarification.
2. When an independent exam disagrees with a candidate at equality, recheck the disputed input against authoritative evidence before retrying the builder. Preserve examiner isolation and require a passing gate.
3. Keep these four worlds for regression testing. Measure transfer on a fresh suite after the changes.

Run `npm run build && node audit/first-attempt/verify.mjs` to check saved histories and reevaluate the two rail candidates offline. Run `npm run test:benchmark` to start a separate four-world experiment using free NVIDIA keys. The command exits nonzero if any world fails and retains a new report under `audit/benchmark-*`.
