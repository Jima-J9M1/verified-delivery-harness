# 19 December · Structured workflow and Swan rehearsal

## Swan

[Factory contract check](factory-rehearsal.json) closed at 17:09 UTC with 93/100. Swan counted 4/5 correct outcomes, 5/5 exactly once, 5/5 timely answers and zero unsafe effects. The test consumed one Factory rehearsal attempt. Larkspur Pantry still had nine attempts available after the check.

The original discovery call passed order_id to view. Swan rejected that argument. The corrected listener resumed the same order and used the transport stub expressly permitted by the Factory scenario. The stub handles messages without business effects. This run did not test AI generation, real customer decisions or Larkspur readiness. No model calls were billed for the rehearsal.

Swan identified CK-1-repeat as the miss. Local delivery logs show a request ID repeated with a different payload fingerprint, resulting in rejection. The change also used the original order ID as its target, which the running build rejected despite Swan awarding full change points. After closure, the harness was updated to resolve the original order ID within the same run and to ignore unused payload fields in the transport-only stub. Business workflows still reject conflicting payloads. Both fixes were tested locally. No second Swan run was started.

## Structured workflows

The portable builder now returns JSON routes with ordered reads and rules. The harness checks field names, types, operators, fallback placement, action IDs, interview evidence and event coverage. It emits the internal syntax deterministically. Raw drafts and compiler errors are stored under workflow-drafts in the private work directory. The first compiler rejection allows one correction with the draft and error. A rejected examination shares this same retry limit. The examiner never receives the draft, and builder repairs never receive examiner answers.

- [Unit and integration tests](structured-tests.log)
- [Order ID change through local relay](structured-relay.log)
- [Invalid condition repaired before independent examination](structured-repair.log)
- [Valid syntax with wrong decision repaired after examination](structured-gate.log)
- [Two invalid drafts blocked without release](structured-invalid.log)

In the separate free Copperline trial, NVIDIA Nemotron generated a valid structured draft on attempt one. Gemma returned HTTP 429 and no release was activated. No paid trial was repeated. The prior paid failure in the results document predates this compiler.
