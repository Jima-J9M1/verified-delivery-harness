# Harness retest · 19 December 2026

The [initial audit](README.md) records the earlier failures. The following results cover the revised code. They apply to local synthetic worlds running inside a Linux amd64 container with external networking disabled. No official run or submission was made.

## Measured outcomes

[213 automated tests](full.log) passed. Each shift passed 19 local assertions in the [short outage](short-checks.txt) and [extended outage](final-checks.txt) reports. These are repeated assertions, not 38 distinct tests. See the [build log](rebuild.log) and [metrics](metrics.jsonl).

| Shift | Signed delivery attempts | Replays | Attempt errors | p95 handler time | Longest handler |
|---|---:|---:|---:|---:|---:|
| [One failed credit call](short.log) | 45 | 12 | 0 | 84.97 ms | 544.15 ms |
| [Three failed credit calls](final.log) | 45 | 12 | 1 | 85.45 ms | 1532.64 ms |

The error in the extended shift is intentional. The payment service failed until the driver restored it and submitted the approval again. The [service log](run-Vdhtdf/faults.log) shows three failures followed by one successful credit for 29,200 cents. [World state](run-Vdhtdf/effects.json) confirms the balance. No automatic repayment occurs without redelivery.

The driver sent 17 scheduled jobs before, during and after a switch. All returned handled. The two versions are visible in the traffic row of each log. Timing measures the handler through result creation, excluding network transit and the final log write. The [metrics script](metrics.mjs) reads raw delivery and stage rows. The deterministic policy releases made zero model calls. Neither total operating cost nor performance against Swan's baseline was measured.

## What changed

- Approval decisions, completed payment, reply and status steps persist. Concurrent deliveries share work. A conflicting decision is rejected. Payment idempotency keys remain necessary for a crash between external success and local persistence. The store assumes one harness process.
- Request replay uses product, run and request identity. A changed payload under the same ID is rejected. Successful ticket results survive a fresh request ID and retain their decision version. A missing ticket gets one more lookup after 120 ms. The cause of historical Swan lookup misses remains unknown.
- The holiday request and narrowly specified refund window changes are supported. A seven-day limit allows day seven and prevents a refund on day eight. Unsupported wording fails before a switch. Restart restores the saved active policy for supported engines. Old order files without a saved policy need separate reconciliation. An unsuccessful live notification after activation is recorded separately.
- Discovery now asks follow-ups on unclear money and rule fields. The original rental fixture still cannot release. It lacks confirmation of the booking source, refund amount and complete rules. Requiring both a release and a refusal for that input would be contradictory. The revised [checker](check.mjs) tests refusal and a separate clarified order. The [clarified interview](run-Vdhtdf/data/conversations/confirmed.jsonl) authorized the single-deposit contract. It produced a 14-day policy with a $75 approval threshold and returned exactly $70 on a synthetic booking.
- The policy packager creates a Git repository with the trusted compiled module, specification, order reference and decision entry point. Boundary checks run twice before activation. The six live releases per shift have matching repository objects, ledger entries and gate records. The temporary bare [Git remote](run-Vdhtdf/remote.git) stayed inside the test workspace. A Git commit identifies a packaged policy module. It does not demonstrate an AI-authored application, hosted issue or independent examiner isolation.
- A daily event with an empty object writes a local report for the supplied virtual date. Other schedules require their own defined task. No external message is sent.

## Configuration and remaining work

Use Node, Git and the setup in the [harness README](../README.md). Run the [reproduction commands](README.md#reproduce-from-the-harness-directory) and then run the following command from the harness folder.

```sh
node audit/metrics.mjs audit/retest.log audit/retest-outage.log
```

The data root uses HARNESS_DATA_DIR, then SIMHOURS_WORKDIR, then ./data. SIMHOURS_GIT_REMOTE enables publishing gated policy commits under refs/heads/products/{product_id}. Leave it unset for local-only storage. The audit driver supplies a temporary local remote. GitHub repository creation requires HARNESS_GITHUB_TOKEN explicitly. The static mock product was removed. Submit an order before delivering traffic. SIMHOURS_BUDGET_USD sets the stage-loop limit. Zero blocks the first model stage. Positive budgets are evaluated between stages and do not guarantee a hard global cap across concurrent builds.

The production gap is arbitrary client generation. The deposit and Halden engines are templates. A new domain still requires confirmed service contracts, an authorized model catalog and prices, a working build environment, isolated examiner checks and a verified candidate. The live Git server, model gateway, relay, Friday scenario, and official sandbox were not exercised. The local Docker test starts the server through the test driver. Do not submit local logs as Swan run evidence.

## Portable workflow retest

[223 automated tests](portable-tests.log) passed. The [Linux amd64 build](portable-build.log) ran with external networking disabled for the [four-world run](portable-worlds.log) and [19 legacy outage checks](portable-legacy.txt). Copperline used a scripted HTTP gateway with synthetic usage. The first draft failed at the exact quantity limit. The second passed the same examiner cases, and the driver checked the [resulting effects and release](worlds-1d11dx/outcome.json). The [Mac regression](portable-mac.log) ran the three baseline clients and Lantern Gallery with Apple on-device inference.

The five worlds span two runs. No live gateway, paid model or graded Swan attempt was used. The gateway fixture tests transport, cost accounting and release control. It gives no measure of model accuracy on unfamiliar interviews.

## Juniper Quay retest

[226 tests](quay-tests.log) passed. The [Linux amd64 simulation](quay-worlds.log) covered the four baseline worlds and scripted gateway. The [Mac simulation](quay-mac.log) covered the baseline and Apple on-device gallery. The [legacy outage checks](quay-legacy.txt) also passed. Six distinct clients ran across these two simulations.

[Freight effects and release commits](worlds-0nx5AO/outcome.json) show two releases. A third candidate that dropped the callback dependency was blocked. The driver checked malformed facts, early and incorrectly signed approvals, denial, restart, an old pending approval and duplicate new approvals. The harness binds approvals to a shared entity reference and reads decisions from the authoritative tool. This is local signed MCP traffic. External Swan delivery and independent callback identifiers remain unverified.

## Meridian Seat Desk

[228 tests](mapped-tests.log) passed. The [Linux simulation](mapped-worlds.log) and [Apple on-device regression](mapped-mac.log) covered five shared baseline worlds plus Copperline and Lantern Gallery respectively. The [legacy outage report](mapped-legacy.txt) passed 19 checks. The Linux gateway responses were scripted. Neither run contacted Swan.

The [signed driver](../worlds/run.mjs) sent ticket_id and order_id, followed booking.site_id to a third service and mapped venue.instructions to a required reply body. The first service record had to corroborate the supplied order ID. An injected payload body, mismatched IDs and missing instructions produced no writes. After three lost acknowledgments, restart and redelivery reused the original body and operation key despite changed instructions. The [Linux outcome](worlds-2Ft2Ob/outcome.json) and [Mac outcome](worlds-d9uHYb/outcome.json) show a single reply effect and a separate held ticket.

The archive and Meridian shared archive-v1 as their order ID. Both releases remained accessible with run_id after restart. The earlier archive handled a new delivery. [Original probe rerun](mapped-probes.log) also confirms that both records survive and that the reply tool can be discovered. Its deliberately unmapped single-reference route still refuses an extra field. The positive test uses the [explicit service contract](../worlds/README.md#meridian-seat-desk). Automatic mapping, non-string arguments, outputs from writes and external settlement callbacks remain open.

## Spindle discovery

[231 tests](inferred-tests.log) passed alongside [19 legacy outage assertions](inferred-legacy.txt). The [Linux run](inferred-worlds.log) used six baseline clients plus the scripted gateway. The [Mac run](inferred-mac.log) used the six baseline clients plus Apple on-device inference. Eight distinct workflow worlds ran across both tests.

[Linux state](worlds-xaXHfd/outcome.json) and [Mac state](worlds-Usk92C/outcome.json) each show 18 practice reads across three revisions and one release. The initial build inferred five tool mappings. A competing source stopped compilation. The independent grader rejected a unique but wrong source. After restart the original version served a fresh pickup and queued an unfinished job. Inspection of both released mold.json files confirmed job.desk_id and counter.body paths and no practice reply text.

Discovery uses structured interview rules, matching argument names, local practice payloads and a grader that confirms the mapping. See the [contract and limits](../worlds/README.md#spindle-repair-counter). No official Swan run or live model gateway was used.

## Tideway clarification

[234 automated tests](labels-tests.log) and [19 legacy outage checks](labels-legacy.txt) passed. The [Linux simulation](labels-worlds.log) and [Mac simulation](labels-mac.log) ran seven shared baseline clients plus Copperline with the scripted gateway and Lantern Gallery with on-device inference respectively. Nine distinct workflow worlds ran across the two simulations.

[Linux records](worlds-VL9x5U/outcome.json) and [Mac records](worlds-Lsba86/outcome.json) each show 16 practice reads, seven clarification questions and one release across four Tideway orders. Uncertainty and disagreement stopped compilation. The grader rejected unanimous selection of the wrong field. Both released Git plans contain input.trip_id, sailing.arrival_terminal_id and terminal.public_notice as the selected paths. No sample trip IDs or sample messages appeared in the released plans. After restart a duplicate arrival produced no extra notice.

The [Tideway contract](../worlds/README.md#tideway-ferry-desk) relies on local practice tools, complete schema labels and structured responses. No official Swan run or paid model call was made.

## Swan Factory relay check · 19 December 2026

Swan MCP ran endpoint_check_contract on the active Factory relay at 13:15 UTC. [Swan's result](swan-relay-check.json) reports six timeouts across health, describe, submit_order, order_status, deliver and change. The check used one daily endpoint check. No scenario or assignment attempt was started. A timeout does not establish whether application decisions would have passed.

No local harness process was listening and this session had no configured relay key. The author MCP connection can initiate checks. It cannot poll the agent inbox on the agent's behalf. Swan only issues a replacement key by revoking the previous key. No credentials were changed.

[234 tests](relay-tests.log) passed. The [local relay rehearsal](relay-only.log) used a synthetic relay and the harness's outbound MCP client, two pollers, duplicate submissions and deliveries, and traffic after a change. The [HTTP regression](relay-http.log) also passed. These results do not establish remote connectivity. The new relay-only launch mode requires HARNESS_RELAY_ONLY=1 and SIMHOURS_RELAY_KEY. The HTTPS listener stays disabled. Run npm run build and node worlds/relay-test.mjs for the local rehearsal.

The remaining live test requires an authenticated relay process and a fresh endpoint_check_contract call. Reusing the failed check's idempotency key returns its recorded result.

## Swan Factory contract retest · 19 December 2026

[Swan’s contract result](swan-relay-retest.json) at 13:23 UTC passed all nine rules for factory@1.0.0. The [earlier check](swan-relay-check.json) timed out. After the approved relay key rotation, the current build connected to Swan in relay-only mode with a temporary work directory and a zero model budget. The listener was stopped after the check.

Only endpoint_check_contract was called for testing. Checks used today went from one to two. The endpoint run list remained at 21 entries, with zero open runs. No scenario or assignment attempt was started.

This verifies transport and contract behavior. The synthetic order recorded discovery_failed with Invalid URL, the change recorded unsupported_change, and both logged deliveries returned rejected. Swan accepted the protocol replies. No product was built or deployed by this check. Raw temporary state contains test credentials and must remain private.

## Committed application and local relay · 19 December 2026

[236 tests](verified-tests.log) passed. The [offline Linux simulation](casegate-worlds.log), [Apple simulation](verified-mac.log) and [loopback relay](verified-relay.log) covered ten distinct workflow clients. All 23 passing release records across the overlapping tests had a passing committed-module check. The [legacy outage suite](casegate-legacy.txt) passed 19 assertions. The Linux tests ran before the final Apple-only action title adjustment. No Swan endpoint check, scenario or assignment was started during this work.

The [parcel release](relay-2J4S5s/data/releases/product-b186dc91.jsonl) passed checks at 17, 18 and 19 kg. The driver confirmed three effects for four deliveries. Earlier attempts stopped on a reordered quote and an inconsistent or uncertain model response. The final adapter asks for a verbatim sentence and separates boundary extraction from three fresh predictions. Each prediction needs an unambiguous action and a clear verdict.

The [gallery release history](worlds-0PTbsd/data/releases/product-cd7ca4df.jsonl) shows why both checks matter. The original export reproduced the candidate exactly, but all three decisions failed the examiner. A repaired version passed the same examination and export check. The builder and examiner share the Apple model, so correlated errors remain possible. The [commit gate](../src/workflow/commitGate.ts) verifies execution of trusted compiler output in a separate process. It does not sandbox arbitrary code or prove production compatibility.

## End-to-end model and change rehearsal

See the [model inventory, test evidence and limitations](E2E-MODELS.md). The local parcel relay exercised a live policy change, a targeted staff clarification and delivery retries. No Swan runs were used.

## Submission readiness · 19 December

At 16:42 UTC the [Swan contract check](submission-contract.json) passed all nine rules. The temporary listener stopped after three minutes. The test orders were rejected with Invalid URL and Invalid change target. This verifies protocol behavior only. No graded scenario was started.

The [automated tests](submission-tests.log), [container build](submission-build.log), [offline workflows](submission-worlds.log) and [relay](submission-relay.log) exercise local code. The sandbox requires its own model gateway and Git remote. The local Docker tests inject their own configuration.

The free OpenRouter checks used synthetic Copperline evidence. NVIDIA produced a valid draft on several calls and invalid syntax on others. The independent examiner encountered [provider throttling](router-14.log) and [incomplete output](router-11.log). The gate held the release. The paid key was excluded.

Do not upload .env, raw audit directories or live-data. Verify the real world exposes the expected view fields, suggested questions, event IDs, application credentials and action schemas before relying on interview mode.
