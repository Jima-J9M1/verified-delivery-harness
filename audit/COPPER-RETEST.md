# Copperline paid retest · 19 December

The [three calls](../ledger/synthetic-copper-structured.jsonl) cost $0.00168875 in total. GPT-4.1 mini returned the same [draft](../worlds/fixtures/copper-draft.json) twice. Both attempts used qualified fields for a single lookup and failed compilation. The compiler now accepts the exact declared lookup prefix for a single read and rejects other sources.

After the fix, the saved second draft compiled. Gemini 3.1 Flash Lite received the synthetic brief, tool definitions and [interviews](../conversations/synthetic-copper-structured.jsonl) without the draft. Its [six cases](../worlds/fixtures/copper-exam.json) passed along with four coverage checks. The initial paid execution stopped before release. The [offline replay](copper-replay.log) used both saved outputs, committed a local v1 release and verified ordered effects, pending review, duplicate handling and returns. These are separate stages of a synthetic test. This is not a graded client release.

To repeat without billing, run `npm run build` and `node worlds/run.mjs --replay-copper`. The replay gateway simulates usage. Only the original paid ledger records actual costs. See the [regression suite](copper-regression.log).
