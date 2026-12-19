# Historical Halden Trail deliveries

The JSONL file contains 47 distinct requests from the local idempotency store for the December 16 run. All 47 recorded replies were rejected. The stored timestamp records when the response was persisted. Replays are deduplicated. No customer text or authorization data is exported. This run predates the current code.

## Larkspur Pantry

The [graded run export](01a28f58-029a-756a-81ad-7188cc57ddfd.jsonl) contains 311 delivery records including repeats and the packing report. See the [run report](../audit/LARKSPUR-RUN.md) for limitations.
