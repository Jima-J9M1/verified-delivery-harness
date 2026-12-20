# Local recovery results and host setup

The 20 December practice drill used a synthetic MCP relay on loopback and a disposable SQLite directory. No Swan endpoint or model provider was needed. The [previous ranked debrief](../audit/swan-second/REPORT.md) describes why availability matters.

## Reproduce locally

Run from the harness root with Docker, Git and Node 22.13+.

```sh
npm ci
npm test
node worlds/box-practice/check.mjs
docker build -t harness-shift:practice .
docker run --rm --network none --read-only --tmpfs /tmp --tmpfs /run/secrets \
  -v "$PWD/scripts/shift-recovery.mjs:/app/drill.mjs:ro" \
  harness-shift:practice node drill.mjs --supervised
```

| Failure injected or check | Observed |
|---|---|
| Lost delivery reply followed by SIGKILL | The replacement worker replayed its saved v1 receipt. |
| Repeated failed polls | A new MCP session connected and accepted a change. |
| SIGKILL while reporting the change | The replacement reused the same Git commit for the second report. |
| Old request repeated after change | The receipt matched v1. The log contained just one effect per original request. |
| New delivery | The worker served v2 and wrote a supervisor heartbeat. |
| Wrong approver | A clarification went to the registered channel in the mock. Approval stayed pending until authorized evidence agreed. |
| Box practice | 22 policy checks passed. A specific meal matched 950 cents. Ambiguity stayed pending, the office cancellation was held and an incident was routed once. |

The main suite passed 271 tests. The practice candidate is separate from the generic harness. The drill uses two small synthetic modules to isolate transport and deployment behavior. It does not reproduce Swan service behavior or a 40-minute shift.

## Run one reviewed shift on an always-on host

Use a single worker with a persistent local filesystem that supports SQLite locking. Keep the host running and Docker enabled after reboot. A sleeping laptop cannot poll. The supervisor records successful polls and terminates a stalled worker after two minutes so Compose can restart the container. Heartbeats indicate transport activity only.

1. Set `SHIFT_STATE` to a fresh private absolute directory for this run. Set `RELAY_KEY_FILE` to a private file outside the repository containing only the relay key. Never mount the model credential file. Keep both paths out of the Docker build context.
2. In `$SHIFT_STATE/shift/`, install trusted, reviewed standalone modules `v1.mjs` and optionally `v2.mjs`, each exporting `mold`, `test()` and `start()`. Keep the files immutable during use. Add `approvers.json` mapping each approved channel to an array of authorized actor IDs. Verify that those channels allow clarification posts. Unknown authorities cannot approve.
3. Create `plan.json` in the same directory using the exact reviewed client and requests and lowercase SHA-256 file digests. Obtain them with `shasum -a 256 v1.mjs v2.mjs`. Omit v2 if no change has been reviewed.

```json
{
  "client": "Practice",
  "v1": {"request": "Install v1", "sha256": "<64 hex digits>"},
  "v2": {"request": "Install v2", "sha256": "<64 hex digits>"}
}
```

4. Validate with `docker compose -f deploy/compose.yaml config --quiet`. Check the model and harness attribution for the actual build. Stop competing pollers for the endpoint. Only when authorized to go online, start with `docker compose -f deploy/compose.yaml up -d --build`. Inspect `docker compose -f deploy/compose.yaml ps` and the private shift events log. Preserve state through recovery. Use a fresh directory for another run.

## Remaining limits

The exact-match gate rejects unfamiliar orders. It does not invent new policy or build an unseen product. A report can be sent again after a lost acknowledgement. Remote deduplication of that report depends on the service. Effects require stable downstream idempotency keys. Messages never delivered to this host require upstream redelivery. A wrong actor can prompt a clarification but cannot authorize work. The drill verified a healthy heartbeat, not the full two-minute watchdog expiry or remote host uptime. No host has been deployed.

## Full local rehearsal

Run `docker compose -f deploy/practice.yaml run --rm --build practice` for a 40-minute offline shift. Append `node scripts/shift-recovery.mjs --full` to accelerate it. The synthetic service checks 299 tickets, a packing report and four repeated deliveries. It exercises a change in approval threshold, mismatched actors, refund settlements and replay after changeover. Its three-second response threshold is a local test criterion.

## Reviewed client mode

Run `npm run build` then `node scripts/reviewed-shift.mjs /private/state` from the harness root with the relay key in the ignored .env file. The state directory follows the layout above. Optional shift/interviews.json contains up to 20 objects with person, question and required fields. Each required field is a list of terms checked against a fresh answer. The worker records answers locally and stops activation if a term is missing. This verifies literal terms only. It cannot infer new rules or detect all contradictions. Both the product and interview checklist have to be prepared ahead of time. This mode uses no inference calls.
