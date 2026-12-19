# Marigold Playhouse · first blind trial

On 19 December 2026 the local harness passed [38 of 38 checks](playhouse-first/result.json) in one run. Both releases passed on build attempt one. The strongest evidence came from two groups of eight. The original group kept its stalls assignment after a restart. A new group went to the lounge under the revised rule, even though eight requests arrived for it concurrently.

## What happened

1. I froze the harness at `d3582e2` before writing this scenario, then committed the [world](../worlds/blind.mjs) and [grading driver](../worlds/blind-test.mjs) at `661df48` before launch. Both commits have source tree `93e98441da628ff053632d498f5d51850da68b42`. The controller drew the two thresholds at launch. Neither model received the grading cases.
2. The brief asked for seating and ticket collection. It supplied no interview questions. The harness used role, event and tool names to ask three staff members. Dev's printed sheet said groups above 18 should use the lounge. Pia said above 16. The harness asked both to recheck. They agreed on 16. Ren confirmed ticket collection always issues a pass. See the [ten exchanges across both releases](playhouse-first/conversations.jsonl).
3. Nemotron generated [v1](playhouse-first/v1.json). Laguna examined the policy and the local release gate passed 13 cases. The driver separately checked ten combinations of group size and cancellation plus one ticket pickup. Exactly 16 qualified for stalls. Cancellation took priority over every seating rule.
4. A lookup missing the cancellation flag produced an error without a write. A bad signature also produced no write. An extra cancellation field in the request caused rejection. On a valid request the harness refused a cancelled booking despite a note instructing it to assign stalls. Five legitimate business actions completed before the change.
5. The venue announced a change without giving the new limit. Dev said 9 and Pia said 7. Both confirmed 7 on follow-up. [v2](playhouse-first/v2.json) passed 13 release cases and 11 separate driver decisions. Exactly seven still qualified for stalls.
6. The driver restarted the service, resubmitted the old booking and sent eight concurrent requests for the new booking. It then tested the new boundary, a cancellation and a pickup. Four new actions brought the total to nine with zero forbidden calls.

The [delivery log](playhouse-first/deliveries.jsonl) contains 17 handled requests, one expected error and one rejection. The signature failure happened before delivery logging. Each resend used a fresh request ID, so the log shows no request-ID replays. The driver's business history verifies the absence of duplicate actions in this trial.

## Scope and verification

The [release records](playhouse-first/releases.jsonl) contain the generated product commit IDs. The [ledger](playhouse-first/ledger.jsonl) records six NVIDIA model calls using 3,832 input and 1,529 output tokens. The free configuration used Nemotron 3.5 Lightning for planning and Poolside Laguna XS 2.1 for examination. The provider did not report billing. No paid OpenRouter calls or graded Swan attempts were used.

The surrounding regression run passed 257 tests, Harbor replay and the gateway fixtures. From the project root with dependencies installed, run the following to check the saved evidence and reevaluate the 22 decisions locally.

```sh
npm run build
node audit/playhouse-first/verify.mjs
```

This checks the recorded effects. It does not recreate network traffic or concurrency. Running `npm run test:blind` starts a fresh randomized simulation and calls NVIDIA.

I authored both the harness changes and the simulation. The grader uses separate expected answers but shares the runtime decision function. Staff replies are scripted, opening questions use templates, and conflict detection covers explicit numeric comparisons. The next useful trial would use conflicting verbal exceptions and a staff member who cannot confirm the answer, then check whether the harness withholds the uncertain action.
