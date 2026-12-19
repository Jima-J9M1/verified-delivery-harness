# Reliability checkpoint

Local branch `reliability/p0`. The local tag `baseline/larkspur-97` preserves harness commit `b5bb1cd`. The score of 97 belongs to the prior assisted Larkspur run. This branch has no Swan grade.

## What changed

- The runtime imports old order and idempotency JSON files once into `runtime.sqlite`. Source files remain untouched. New state lives in SQLite. One process owns the work directory, with two supervised relay pollers. A second runtime using that directory fails to acquire the lock. Stop the old listener before starting a replacement.
- The relay journals incoming orders, deliveries and callbacks before acknowledging them. It persists computed replies before sending them, retries failed sends and recovers unfinished work on restart. After eight failed retry cycles it quarantines the record for inspection. The payload of a completed message is cleared. Protect the entire work directory because pending messages and order records can contain credentials.
- A generic workflow saves its decision before writing. The crash test kills a child after the simulated provider accepts a refund, before the local step is saved. Recovery uses the same key. This requires a provider that honors the key. Services without remote deduplication need a balance or transaction lookup before retry.
- Ticket reads merge nested and outer fields. Conflicting text or identity fields raise an error. Customer text is still untrusted. Receipt version labels now come from the release that handled the call.
- The shift adapter verifies approval identity, amount, channel, subject and decision against the original request, authenticated callback and fresh approval read. A trusted local `shift/approvers.json` maps bare channel names to permitted actor IDs, for example `{"finance":["reviewer"]}`. With no mapping, approvals remain blocked. The adapter assumes a trusted relay and trusted product module. This guard applies to the team-chat integration.
- Run `node dist/reconcile.js <runtime-directory>` after building. It reads the optional desk snapshot, event and secondary logs and SQLite queue. Exit 2 indicates discrepancies or unfinished work. The report never issues writes to business services.

## Test evidence

| Check | Result |
| --- | --- |
| Node 25.2.1, npm test | 253 passed including 10 new reliability tests |
| Synthetic worlds, node worlds/run.mjs --gateway | Passed with deterministic local builder and examiner fixtures, including partial writes, signed deliveries, changes and restart |
| Forced process death | One simulated debit after restart, saved decision reused |
| Offline parsing of historical service responses | 298 of 298 included accessible text and order IDs after normalization, including 258 with only outer text |
| Historical reconciliation | Found LR-11 missing, 29 distinct refunds settled and rf_12 unmatched by the main product but present in the secondary log |
| OpenRouter free Copperline | Blocked. Five free builder routes returned HTTP 429, Flint timed out, Liquid exhausted its response budget. Two bounded Liquid attempts returned no usable workflow. No model-generated release passed. |

The live free tests used explicit free model IDs and zero-price constraints. The paid key was excluded from child processes. No Swan run was started. Replay confirms parsing and identifies gaps. It does not recover the lost historical ticket or establish that all 298 would be correctly resolved.

## Remaining boundaries

The historical shift product still owns a JSON desk snapshot. A module can return before its background work completes. The SQLite journal protects harness results through the module's reported completion. It cannot prove completion of work the product has detached. External reconciliation is read-only and currently recognizes the desk event format. A recovery worker for ambiguous external effects, product-level transactions and independent model-based verification remain open. Do not use the legacy live scripts that read orders.json as a current-state source after migration. Keep the baseline's data directory separate when comparing releases.
