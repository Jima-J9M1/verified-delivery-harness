# Results

**Larkspur Pantry scored 97 (High)** on 19 December. The [graded run report](audit/LARKSPUR-RUN.md) covers both releases, operator assistance and a missing local ticket record.

**Paid retest**  The [Copperline report](audit/COPPER-RETEST.md) covers the single-source compiler fix and a successful local replay of saved builder and examiner responses.

**Factory rehearsal**  The [structured workflow and Swan test report](audit/STRUCTURED.md) records the 93/100 Factory rehearsal, the two post-run fixes and remaining limitations. The Factory release was a transport stub.

## 19 December submission review

The synthetic Copperline planning call used GPT-4.1 mini with 661 input and 103 output tokens. It took 2.357 seconds and cost $0.0004292 per the [provider ledger](ledger/synthetic-copper.jsonl). Compilation failed. No examiner, accepted change or delivery followed, so there is no unit cost for an accepted result. This trial assessed whether a paid model could get past free-provider throttling.

> **19 December local update**  See the [retest and current limitations](audit/RETEST.md) for the revised implementation, tests and configuration. The earlier notes below describe prior builds and historical runs. Local releases are separate from Swan submissions.

Cost and time per stage, per accepted change and per delivery, and each routing change with its
reason and effect. Reconciled against `ledger/{product}.jsonl` (`src/stageLoop/ledger.ts`) — every
figure below has to trace to a ledger row or a cited log line, per the Final rubric's gate ("a
figure with no file behind it scores zero on its row").

## Cost per stage

**$0.00, for every release shipped so far** (`halden-trail-v1`, `halden-trail-v2`). Not a
measurement gap: the known-engine path (`src/pipeline/knownEngineJob.ts`) makes zero LLM calls by
design — it ships a hand-validated mold/engine directly rather than running the stage loop. There
is no `ledger/halden-order-1.jsonl` row to cite because no stage ran. This is consistent with the
real Sim Hours run's own debrief, which reported `cost: not measured — the run used no model
gateway`.

## Cost and time per delivery

Not yet reconciled. `live-data/adapter-calls-*.jsonl` (`src/watching/adapterCallLog.ts`) has the
raw per-call records for the real run; this needs a pass to compute per-delivery latency against
`live-data.log`'s `deliver` timestamps. *Pending.*

## Cost and time per accepted change

The one real change (`halden-change-1` → `halden-trail-v2`) also cost $0.00 for the same reason —
`changeOrderJob.ts` deploys a second hand-validated mold, not a stage-loop build. Time from
`submit_order(kind: change)` to `report_change_live`: *pending* a precise read of `live-data.log`'s
timestamps for that order.

## Routing changes

None yet — there is exactly one coding harness/model pair configured
(`HARNESS_CODING_HARNESSES`/`HARNESS_MODELS`, defaulting to `claude-code`/`claude-sonnet-5-5` in
`src/index.ts`), and the stage loop that would route between options has never run a real build
(see RELEASES.md's disclosed gap). Nothing to report here is not an omission — there is no routing
decision to have made yet.

## Pending

Friday's client's per-stage/per-delivery figures, once that run happens — assuming the stage
loop/routed-harness wiring gap (DESIGN.md, "stages and routing") is closed first, since otherwise
there is nothing for this file to measure beyond the same "$0, no stage ran" result.
