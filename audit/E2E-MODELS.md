# End-to-end model rehearsal · 19 December 2026

## What actually ran

Codex maintained the harness code. The Mac harness used Apple's on-device Foundation Models framework through the [Swift adapter](../adapters/local.swift). The adapter uses the default language model with greedy sampling. The logs do not identify an exact model revision or parameter count. The roles run in fresh sessions of the same model and can make correlated errors. The TypeScript compiler produces the executable decision module. A local Git repository records each candidate.

The [Mac and loopback relay log](e2e-confirmed-mac.log) and [model call summary](e2e-summary.json) cover two final simulations. The gallery and parcel workflows together used 18 on-device calls.

| Role | Calls | Function |
|---|---:|---|
| Builder | 3 | Extract the current policy and interview evidence |
| Examiner | 3 | Identify the threshold independently |
| Examiner case | 9 | Predict one decision below, at and above each threshold |
| Repair | 3 | Reconstruct the rejected gallery rule from fresh examples |

Live delivery evaluates saved rules without inference. The [commit gate](../src/workflow/commitGate.ts) checks the exact Git files and executes the exported application in a fresh Node process before activation. The model-free baseline uses structured interviews and practice grading. The [Linux gateway](../worlds/gateway.mjs) returns scripted responses. No paid inference, real Swan traffic or assignment attempt was used.

## What changed

Interview mode now reports its configured models and harness through describe unless the operator explicitly overrides those metadata fields. The previous default advertised Claude even during Apple tests. Other modes retain their previous defaults. Model-call evidence is the record of actual usage.

The parcel manager lowered the staffed-counter rule from 18 kg to 12 kg inclusive. Earlier tests blocked activation when the model marked the new policy or the equality case unclear. The builder and examiner now receive the original request and the active change separately. A temporary change to the Swift instructions caused a gallery regression and was reverted.

For unclear individual cases, the harness asks designated staff to select one authorized action. All respondents must agree. An unclear threshold, unavailable advisor, ambiguous answer or disagreement blocks the change. The [simulated manager](relay-PlRAwI/data/conversations/product-cb527b85.jsonl) confirmed the counter at 12 kg. This test required that additional staff capability. The first version of the fixture did not offer it.

The [two parcel releases](relay-PlRAwI/data/releases/product-cb527b85.jsonl) passed six boundary cases and two Git replays. The driver sent ten parcel deliveries including repeats and observed seven effects. A 15 kg parcel was assigned a locker during the build. A new 15 kg parcel went to the counter after activation. The original retained its locker on replay.

## Limits

This is a compressed local rehearsal. A full-duration Swan shift, production service schemas and real Linux model inference remain unverified. The Linux adapter needs a gateway URL, credential, builder and examiner model IDs, a price ceiling and a budget. See [configuration](../adapters/README.md#portable-workflow-gateway). The separate routed-harness model catalogue still contains placeholders.

## Regression evidence

[Automated tests](e2e-final-tests.log), [model-free relay](e2e-final-relay.log), [offline Linux simulation](e2e-final-worlds.log) and [legacy outage checks](e2e-final-legacy.txt) passed. Across Mac, Linux and the parcel relay there were ten distinct workflow clients. The Mac and Linux suites deliberately inject service errors, early approvals and malformed records. The pass criterion includes blocking unsafe actions and recovering on redelivery. This is not a measurement of ordinary production error rates.
