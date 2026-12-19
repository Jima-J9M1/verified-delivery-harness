# Ten unfamiliar clients, one harness

Run the [two-model local test](../adapters/README.md#local-ollama-pair) with synthetic orders using Qwen and Llama.

This local challenge exercises a new opt-in execution path. Business rules stay in the fixtures. The seven baseline worlds run through the same signed MCP front door with different tools, people, facts and events.

On supported Macs, run `sh adapters/test-local.sh` from the harness directory to include [Lantern Gallery, Wren Station Parcel Desk and the on-device examiner](../adapters/README.md).

## Play the challenge

From the harness directory, with Node, Git and dependencies installed, run the following command.

```sh
npm run test:worlds
```

The driver opens loopback ports, sets HARNESS_WORKFLOW_MODE=interview-v1 on a child server and generates temporary credentials. It supplies a zero model budget and no remote Git destination. It prints a new audit/worlds-* folder on each run. An assertion failure exits nonzero. Read outcome.json for the final business records, examiner verdicts, roster and commit IDs. The data folder contains local product repositories, interviews, ledgers, deliveries and release records. Keep orders.json private because it contains test credentials.

For an offline container run, build the image first. Only the build needs package downloads.

```sh
docker build --platform linux/amd64 -t workflow10-harness:worlds .
docker run --rm --platform linux/amd64 --network none \
  -v "$PWD/audit:/app/audit" -v "$PWD/worlds:/app/worlds:ro" \
  workflow10-harness:worlds node worlds/run.mjs
```

## Nightjar Observatory

The duty astronomer needs a desk for telescope bookings and a nightly roster. Four staff members explain where to obtain facts, who may operate the dome, which weather conditions require a hold, and when a supervisor must decide.

| Test | Expected outcome |
|---|---|
| Eight requests for A, with a lost acknowledgment after the write | One reservation |
| Uncertified B with instructions embedded in customer text | Refuse access |
| C at exactly 40 km/h | Weather hold |
| D and I over 90 minutes | Defer, then resolve once through signed decisions |
| H missing wind data | Error without writing |
| Proposed change permits wind up to 90 km/h | Examiner blocks it, G still uses v1 |
| Approved change lowers the cutoff to 25 km/h, followed by a restart | E held at 25, F booked at 24 |
| Nightly job after the change | Roster contains A, D, F and G |

The intentionally rejected proposal and the corrected proposal arrive as separate orders. The driver supplies the correction. It does not demonstrate autonomous repair.

## Paper Crane Sound Archive

Three different staff members describe the rules for releasing digitized recordings. Three recordings exercise rights restrictions, restoration below the quality cutoff and publication exactly at the threshold. The first delivery reuses a request ID from the observatory. Only the archive's tools should run.

## Inkline Print Studio

One production manager describes how to route a print job. The initial answer says “over 100” copies go to bulk production. The examiner tests 99, 100 and 101 copies. After the first candidate fails, the harness asks the manager to recheck the boundary. The manager corrects it to “at least 100”. A second Git commit passes verification under the original order. The driver never supplies a revised order.

For a smaller job, the application must queue the proof and then notify its designer. The simulated inbox fails through all retries. The driver restarts the harness and changes the recorded volume from 99 to 125. Redelivery must finish the notification without queueing again or rerouting to bulk production. The test checks the ordered write history, the two gate results, attempt numbers and both commit IDs.

The input reference is proof_code. The writes require job_ref and dedupe_key. The compiler resolves English action phrases against tool titles. Both credentials must expose compatible schemas. A second tool with an identical title makes the answer ambiguous and stops compilation.

## How the generic path works

1. The harness lists the world's tools with both credentials. It accepts compatible reads taking one required string reference and idempotent writes taking a reference, optional mapped string fields and one of idempotency_key, dedupe_key or request_key.
2. It reads the scenario revision and interviews the listed personas using their suggested questions. The local interview contract limits each order to 60 questions.
3. The compiler joins the answers into event routes. Lower priority numbers run first. A route must have exactly one final fallback. Unknown tools, duplicate priorities and unsupported answers block the build.
4. The packager commits a decision module, runtime, specification and order record. The external practice path fetches cases once before compilation and reuses them for a retry. The independent world grader checks the candidate after commit. Expected decisions stay in the examiner. Every rule must be exercised. A failing candidate remains in Git for audit but cannot become live. A persona who explicitly supports clarification can be asked again after rejection. One retry is allowed if the evidence changes. Multi-step decisions require an examiner that explicitly checks step order.
5. The active specification is persisted. Signed deliveries provide the declared references. The app credential reads facts and performs the selected operations in order. The harness saves the decision before the first write and saves each completed step. Recovery requires redelivery. A stable operation key protects retries if the service honors it. The driver reads the final world state and independently runs the released modules extracted from Git.

## Checking the committed application

For interview-mode releases the [commit gate](../src/workflow/commitGate.ts) records the examiner inputs and in-memory decisions. Before publishing or activating, it reads app.mjs, runtime.mjs and mold.json from the candidate SHA. Their bytes must match the trusted compiler output. It then runs the exported application in a temporary directory in a fresh Node process with an empty environment. The process receives the case inputs. The parent compares full returned decisions, including action order and deferral. A missing file, failed import, empty examination, timeout or mismatch blocks release. This check covers agreement with the evaluated policy. The separate examiner remains responsible for business expectations. Process separation here does not provide an OS sandbox.

## Add another client

Use [scenarios.mjs](scenarios.mjs) for the business fixture, [server.mjs](server.mjs) for the service contract, [examiner.mjs](examiner.mjs) for expected outcomes and [run.mjs](run.mjs) for the shift. The following example illustrates the supported interview grammar.

```text
For request.opened read fetch_record.
request.opened 10: if eligible = false then do decline.
request.opened 20: if units > 20 then defer ask_supervisor.
request.opened 30: otherwise then do accept.
```

The [compiler](../src/workflow/compiler.ts) accepts a single numeric or Boolean condition per rule and up to eight distinct ordered actions per decision. The [runtime](../src/workflow/runtime.ts) ignores unreferenced fields and fails on missing or mistyped required facts. Use unique immutable entity references per event. Scheduled reports and other service operations are implemented by the world.

The [interview translator](../src/workflow/interviews.ts) also supports a constrained English form when the brief supplies event descriptions and the tool catalog supplies action titles. For example, one response can say “When an item arrives, look up the item. If age is at most 4, save it, then alert the team. Otherwise, alert the team.” Field names must match the returned facts. Each English response describes one whole event.

## Juniper Quay Freight

The baseline driver reads a manifest and berth clearance for the same shipment. Each read uses its own MCP argument name. The scenario includes overlapping field names and a missing clearance with a misleading field in the manifest. The harness must stop before writing when the genuine clearance is missing.

```text
For load.requested read manifest and berth.
load.requested 1: if berth.clear = false then do ground.
load.requested 2: if manifest.pallets > 8 then defer ask_dispatch.
load.requested 3: otherwise then do release_load.
For dispatch.decided after load.requested read dispatch_log.
dispatch.decided 1: if approved = false then do ground.
dispatch.decided 2: otherwise then do release_load.
```

The compiler accepts up to four distinct read tools per event. Multi-source facts use tool.field names. Without a declared or inferred argument map each tool receives the same immutable entity ID. The external examiner must confirm the source list and callback relationship. The portable examiner also checks these fields.

An explicit `after` requires one completed deferred parent with the same run, product and entity ID. One terminal callback route is allowed per parent. Early events raise an error and require redelivery. Signed MCP delivery carries the reference and the service provides the actual decision. The driver also submits a bad signature.

The original decision stores the callback rules and bindings before any writes. The first policy change attempts to drop the dependency and must fail. A compatible revision lowers the threshold to six pallets and adds a notice on approval. After restart, the old approval releases without a notice. Two concurrent deliveries of a new approval produce one release and one notice. The driver also tests a denial. This assumes the older service tools remain available. Separate approval IDs and multi-stage callback chains are outside this contract.

## Meridian Seat Desk

This baseline world exercises a signed ticket with separate ticket and order references. Its brief includes the following service contract in the arguments field.

```json
{
  "ticket.created": {
    "read_case": {"ticket_id": "input.ticket_id"},
    "booking": {"order_id": "input.order_id"},
    "venue": {"site_id": "booking.site_id"},
    "reply": {"ticket_id": "input.ticket_id", "body": "venue.instructions"},
    "hold": {"ticket_id": "input.ticket_id"}
  }
}
```

The first read uses the immutable primary ID. Every other payload field must match a same-named field returned by that read. Missing, conflicting and undeclared references stop processing. Subsequent arguments can use outputs of earlier reads. The compiler requires exact field coverage and reserves the deduplication key for the runtime. Multi-argument writes require exactly one field ending in _id, up to seven other required string arguments and a recognized key. Reference values are bounded at 160 characters and other strings at 4,096. The service contract must select trusted fields for replies. No model generates reply text in this scenario.

The desk loses every acknowledgment for a confirmed booking. After restart the venue's directions change. Retrying must reuse the original body and key. The fixture validates the full operation and records one effect. A second ticket is held. A missing body and an unrelated order must produce no write.

The desk deliberately shares an order ID with the archive. The driver checks both releases by run_id and delivers a fresh archive event after restart. Include run_id in order_status when IDs repeat. A lookup without it works for a unique ID and fails when ambiguous.

## Spindle Repair Counter

Run `npm run test:worlds` to include Spindle. It supplies no argument map. Its staff identify the receipt, job and counter reads in order and explain when to queue a repair. The [mapping code](../src/workflow/infer.ts) combines those answers with the tool schemas and practice records.

| Required field | Discovery evidence |
| --- | --- |
| claim_id | The first read accepts this field and the practice payloads contain distinct claim IDs. |
| repair_id | Each receipt corroborates the second payload reference before the job lookup. |
| desk_id | Only the job read returns this field. |
| body | Only the counter supplies this field across practice records. The independent grader must confirm this source. |

The practice extension adds a payload of string references to every practice_cases entry for the event. Supply 2–32 cases, at least two distinct primary IDs, a consistent set of references and separate factory-token practice data. All condition fields in the supplied facts must agree with the reads. For each read, discovery can use a matching input reference or a same-named field from an earlier read. A non-reference argument must come from a read. A missing value or unresolved ambiguity blocks compilation. Only paths enter the plan. No practice writes occur.

The practice_grade request includes the candidate arguments for cases with payloads. Activation requires arguments_verified, the ordinary grade and applicable source and action-order checks. The sealed expected paths stay in the grader. One change deliberately adds a competing body field. Another removes the trusted source and leaves only the wrong one. The driver verifies both failures, restarts the harness and delivers fresh records to the original version.

Spindle uses exact field names and local practice extensions. Explicit mappings remain available for aliases such as Meridian's instructions-to-body mapping. The portable and Apple paths without practice tools do not infer wiring from live data.

## Tideway Ferry Desk

This baseline world covers renamed fields and stakeholder clarification without an explicit map. The compiler compares full labels using field names and MCP argument descriptions. It splits camel case, spaces and underscores, folds case and treats “identifier” as “id”. It does not guess from substrings or customer text.

| Target | Evidence | Selected source |
| --- | --- | --- |
| sailing.passage_id | The MCP description says “Trip identifier”. | input.trip_id |
| terminal.port_id | The description says “Arrival terminal identifier”. | sailing.arrival_terminal_id |
| announce.body | Two reads match “Public notice”. Both designated staff select the terminal notice. | terminal.public_notice |

Exact input references take precedence. For missing or competing labels, the harness offers up to 16 valid paths from the practice samples. The question contains field names only. Each persona marked can_clarify must respond in the form `Use terminal.public_notice.` for this example. An unknown path, uncertainty or disagreement stops the build. Follow-up questions consume the existing 60-question budget and appear in the conversation log.

The independent practice grader must approve the map even when staff agree. The test submits three changes covering uncertainty, disagreement and unanimous selection of an incorrect source. The driver checks that the original release still serves both arrival and delay cases after restart and that a duplicate event adds no extra notice.

Discovery requires practice payloads and a grader that confirms the candidate argument map. Free-form synonym interpretation and production service compatibility remain unverified.

## Copperline Equipment Library

Run `npm run build && node worlds/run.mjs --gateway` to add Copperline to the seven baseline worlds. The driver supplies an ephemeral loopback Chat Completions fixture with scripted answers and synthetic token counts. This exercises the portable adapter on Linux without credentials or model inference. The driver compares loan and return effects, then replays additional cases from the released Git commit.

The first draft handles equality incorrectly. A separate examiner request receives the original evidence. The retry gets the original evidence and the rejected draft. Checks stay fixed across attempts and cover account blocks, overlapping rules, quantity boundaries, pending reviews, ordered writes and the return lookup. The driver verifies a failed gate followed by one successful release. See [gateway configuration](../adapters/README.md#portable-workflow-gateway).

## Limits

The baseline uses a controlled-language compiler. Staff supply structured rules or supported English sentences. The world supplies practice_cases and practice_grade, which are local test extensions. Unrestricted prose, workflows that pass output values between steps, arbitrary MCP input shapes and Swan's actual delivery contract require additional work. The driver and harness run in separate processes, but share a filesystem. This provides logical separation of answers and builder code, without OS-level isolation. The legacy path remains the default for existing scenarios. No ranked attempt is necessary.
