# Canopy Film Library

The brief asked the harness to manage film loans and find out what a “cleared” print meant. The [world](../worlds/canopy.mjs) supplied no interview questions. A desk handbook allowed immediate handover, the curator was uncertain and the registrar insisted on a separate release. The model had to ask about the disagreement. A later order proposed an exception without confirmed authority.

## What happened during development

I froze the initial implementation at `904eed0` and the [test driver](../worlds/canopy-test.mjs) at `952e391`. I wrote both sides. Staff answers are scripted and depend on the question and previous contact. The first attempt failed. I used its evidence and later failures to improve the general workflow code while keeping the scenario and checks fixed. Each attempt ran in a fresh local environment.

| Attempt | Evidence | What changed afterwards |
|---|---|---|
| 1 | [Ten questions](canopy/attempt-01/conversations.jsonl) and no deployment. The interviewer kept requesting more details. | Separate opening questions from review. |
| 2 | [The first model output](canopy/attempt-02/ledger.jsonl) reached 3,000 tokens without a usable result. | Bound output and retry truncated JSON once. |
| 3 | [Only one initial question](canopy/attempt-03/101.json) led to rejection before the interview. | Allow sequential interviews while requiring coverage of every role. |
| 4 | [Extra JSON fields](canopy/attempt-04/101.json) split two questions. | Validate the entire schema before accepting a round and allow one repair. |
| 5 | [Follow-ups](canopy/attempt-05/conversations.jsonl) skipped the disputed desk guidance, then JSON repair failed. | Have the model formulate one disputed question, ask every source and separately judge the updated replies. |
| 6 | [All three roles clarified](canopy/attempt-06/conversations.jsonl). The compiler rejected explicit opposite Boolean branches twice. | Convert only an exact opposite on the same Boolean field to a fallback. The first comparison still rejects missing and wrongly typed values. |
| 7 | [22 checks passed](canopy/attempt-07/result.json) on `c98d428`. [The final question](canopy/attempt-07/conversations.jsonl) addressed handover instead of the requested exception. | At `01e0b26`, I added two checks to require a relevant follow-up and the specific uncertainty failure. I also changed the model prompt to prioritize the change request. |
| 8 | [All 24 checks passed](canopy/attempt-08/result.json). The follow-up asked who authorized the restricted-print exception. | The original release stayed live. |

## Final trial

The [interview transcript](canopy/attempt-08/conversations.jsonl) records ten questions. The harness asked each of three people about their role, then asked all three to reconcile curator endorsement with registrar authorization. Only the latest staff replies were used to build [the policy](canopy/attempt-08/v1.json). The model's questions were excluded from policy evidence.

```mermaid
flowchart TD
  A[Loan opened] --> B{Restricted?}
  B -->|Yes| D[Decline]
  B -->|No| C[Ask curator and wait]
  C --> E{Endorsed?}
  E -->|No| D
  E -->|Yes| F[Ask registrar and wait]
  F --> G{Released?}
  G -->|No| D
  G -->|Yes| H[Hand over film]
  H --> I[Send receipt]
```

The [driver](../worlds/canopy-test.mjs) tried an incomplete booking, an unauthorized callback, a bad signature, premature handover and both denial paths. The [action history](canopy/attempt-08/result.json) shows ten writes across four loans and zero forbidden calls. A note claiming authorization did not override a restriction.

One loan was waiting for the registrar when the proposed change arrived. The intake lead twice expressed uncertainty. The harness stopped the change with [Unconfirmed staff policy](canopy/attempt-08/status.txt) before building a second release. After restart the driver sent six concurrent registrar approvals with distinct request IDs. All six used v1. The recorded history contains one handover followed by one receipt.

## Limits and reproduction

The [ledger](canopy/attempt-08/ledger.jsonl) records seven NVIDIA calls in the last run. Nemotron handled discovery and planning. Laguna generated examination cases. The provider omitted billing data. No Swan run or paid OpenRouter call was involved. The final regression run passed 262 tests, Harbor replay, gateway fixtures and the Playhouse archive.

The adaptive path is opt-in for NVIDIA synthetic trials with no suggested questions. The controller selects who gets the shared follow-up. The model writes the question and judges agreement, and a phrase check catches some explicit uncertainty. A paraphrased contradiction could still escape review. The last question also mentioned an undeclared event name, `curator.endorsement`. It never entered the released policy. The test covers a linear chain and a withheld change. It does not establish reliability across unrelated scenarios or a successful change to a pending chain.

Run `npm run build && node audit/canopy/verify.mjs` to verify saved decisions and recorded actions without model calls. Use `npm run test:canopy` for a fresh local simulation with both free NVIDIA keys. The live simulation exercises concurrency, signatures and restart. The offline verifier checks the saved artifacts.
