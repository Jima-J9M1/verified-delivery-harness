# NVIDIA synthetic workflow check

From the harness directory, run `npm run test:nvidia`. The command compiles the harness, starts the local world server and uses the NVIDIA chat API for the Copperline builder and examiner. The other worlds exercise deterministic fixtures. No Swan attempt or OpenRouter request is required. The launcher passes only the selected NVIDIA keys and model configuration to the local runner, alongside PATH and HOME.

Use `NVIDIA_FREE_BUILDER_KEY` and `NVIDIA_FREE_EXAMINER_KEY` in an untracked .env file. The original aliases `NVIDIA_FREE_FREE_API` and `NVIDEIA_FREE_API_2` work too. Use different keys. Optional model overrides are `NVIDIA_BUILDER_MODEL` and `NVIDIA_EXAMINER_MODEL`. After compiling, `node adapters/nvidia-check.mjs` sends a small request per role.

## Verified result

The synthetic run on 19 December used Nemotron 3.5 Lightning for planning and Poolside Laguna XS 2.1 for independent examination. The examiner received the interview context without the builder draft. The builder produced a valid workflow on the first call of this successful run. The examiner produced 10 cases. All 15 gate checks passed. The driver then checked action order, blocked loans, a deferred review, returns and duplicate handling. The regression suite passed 254 tests.

| Role | Model | Input tokens | Output tokens |
| --- | --- | ---: | ---: |
| Builder | nvidia/nemotron-3.5-lightning-30b-a3b | 662 | 232 |
| Examiner | poolside/laguna-xs-2.1 | 564 | 611 |

[Plan](nvidia-copper/product-f687623c-builder-1.json) · [Independent cases](nvidia-copper/product-f687623c-examiner-1.json) · [Ledger](nvidia-copper/product-f687623c.jsonl) · [Release checks](nvidia-copper/release.jsonl)

Earlier attempts included timeouts, a model-name mismatch and invalid drafts. The final prompt included a worked example with similar decision structure and different names. This is a known synthetic regression, so generalization requires a fresh world. The NVIDIA adapter now permits Copperline and [Harbor Logistics](HARBOR.md) synthetic runs. Approval and delivery behavior in other worlds has not been graded with these models.

NVIDIA did not return a price. The ledger flags those calls with costReported=false. A zero in the local budget column cannot verify provider billing. The paid OpenRouter key was excluded.
