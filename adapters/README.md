# On-device interview and independent checks

Run `sh adapters/test-local.sh` from the harness directory on a Mac with Swift, Apple Foundation Models available for inference, Git, Node and the project dependencies installed. The script compiles the local adapter and starts the seven baseline simulations plus Lantern Gallery. It then starts a separate loopback relay rehearsal with Nightjar and Wren Station Parcel Desk. The world and Git repositories are local. The gallery makes no paid calls.

## Lantern Gallery

The gallery supplies a free-form interview, one event, a numeric record field, one lookup and two write tools. It has no practice_cases or practice_grade endpoint. The driver independently checks the final bookings and replays extra inputs against the committed module.

1. The builder reads the request, tool titles, record field and staff replies. Swift guided generation returns a cutoff, its inclusive or exclusive comparison, two actions and a quotation. TypeScript checks the quotation against the interview, validates tool names and compiles only supported operations.
2. The examiner runs after the candidate commit. A separate process gets the original evidence without the candidate, its instructions or previous model session. It identifies the boundary, which must appear in an interview. Three fresh sessions predict outcomes for individual records one unit below, exactly at and one unit above that boundary. A clear model answer must uniquely match a service ID or complete advertised title. An unclear case requires explicit agreement from all designated staff who can clarify. The question gives the record value and allowed actions without revealing the proposed decision. If nobody can confirm it, the gate blocks the release. An unclear boundary itself still blocks release.
3. A disagreement blocks activation. For one repair attempt, the harness uses the builder's own cutoff to create three concrete records and calculates their numeric relation to that cutoff. Each fresh session selects an action. The harness reconstructs the rule if the answers are consistent. The first examination stays fixed. The repair receives no private examiner answers.
4. Each signed live event uses the saved rule. The model never selects tools from a customer's message. Duplicate deliveries reuse the result.

## Wren Station Parcel Desk

Run `node worlds/relay-test.mjs --model` after building the local Swift adapter. This test starts a local MCP relay with synthetic credentials, using the real relay client. The parcel client has no practice grader. Its staff describe a weight threshold in ordinary language. The independent driver expects two distinct parcels at or above 18 kg to go to the counter and a lighter parcel to receive a locker. It redelivers the 18 kg record with a different request ID and checks for exactly three effects. The driver verifies a passing committed-module result for both releases.

The second order lowers the inclusive threshold to 12 kg. A 15 kg record arrives during the build and must retain its locker decision across retries. A different 15 kg record after activation goes to the counter. New records at 11 and 12 kg check the revised boundary. Across both releases the driver checks ten deliveries and seven effects, including concurrent duplicates. The test uses simulated staff and checks that delivery after activation adds no model calls.

## Configuration and evidence

The local test driver sets HARNESS_WORKFLOW_MODE=interview-v1 and HARNESS_LOCAL_MODEL_BIN to the absolute path of the compiled adapter. Set the executable path only from trusted deployment configuration. If the world advertises either practice tool, the harness retains the world examiner path. The on-device path requires a numeric_field in the brief and matching event and tool metadata. Missing prerequisites block release.

The script prints the run directory. Under data, model-calls records raw model outputs, timestamps and role. Token counts are unavailable and stored as null. The ledger measures the deterministic packaging and gate operations. The model-calls and gate durations can overlap. Keep the run directory private since it includes transcripts, examiner evidence and local access tokens.

## Scope

This path supports one positive integer cutoff and two actions for one event. It assumes a single numeric decision and should not be used to approve policies with additional exceptions. The same underlying model can make correlated mistakes in separate sessions. Independent driver assertions add a second check for this simulation. Model outputs can vary across Macs and model versions. The Swift adapter does not run in the Linux sandbox. The portable seven-world suite remains available via `npm run test:worlds`.

## Portable workflow gateway

This is an optional provider for worlds without either practice grading tool. Set both HARNESS_WORKFLOW_MODE=interview-v1 and HARNESS_WORKFLOW_PROVIDER=openai-compatible. The gateway receives the request, interviews, event map and matched tool metadata. Enable it only for an endpoint authorized to receive that material.

| Environment variable | Required value |
| --- | --- |
| SIMHOURS_MODEL_OPENAI_BASE_URL | HTTPS API base including the version path. The adapter appends /chat/completions. Local tests use HTTP on 127.0.0.1. |
| SIMHOURS_MODEL_API_KEY | Bearer token supplied to the server process |
| HARNESS_BUILDER_MODEL and HARNESS_EXAMINER_MODEL | Model IDs supporting JSON object responses, max_tokens and usage reporting |
| HARNESS_MAX_USD_PER_MILLION | Positive upper price per million tokens across both models and both token directions |
| SIMHOURS_BUDGET_USD | Positive spending limit for this adapter in one work directory |

Use one harness process per work directory. The adapter reserves an estimate based on request bytes, 512 framing tokens and 3,000 output tokens. Reported usage replaces the estimate at the configured upper price. Missing usage leaves the reservation charged. This estimate depends on gateway pricing and tokenization. It excludes other consumers and cannot enforce an account-wide billing limit.

The builder must use exact field names and integer cutoffs present in the same interview reply. It generates decision lists interpreted by the existing runtime. The examiner receives a separate request and predicts lookups, ordered writes and pending status. The gate requires branch coverage, adjacent integer cases, both Boolean values and overlapping conditions on distinct fields. A rejected gate permits one new draft. Invalid responses stop the build. The two configured model IDs must differ. A remote gateway can still alias the same weights. The local fixture tests the protocol and release controls. Live gateway compatibility and inference quality remain unverified.

## Local Ollama pair

Start Ollama locally and install the test models once. Run these commands from the harness directory.

```sh
ollama pull qwen2.5:3b
ollama pull llama3.2:3b
sh adapters/test-ollama.sh docker
```

Docker Desktop runs the Linux amd64 harness and reaches Ollama on the host. For native Node use `sh adapters/test-ollama.sh native`. The script runs the synthetic relay and world tests sequentially. It never starts a Swan run. No model API key is required.

The test wrappers select `HARNESS_WORKFLOW_MODE=interview-v1` and `HARNESS_WORKFLOW_PROVIDER=ollama`. Application deployments must also supply `HARNESS_BUILDER_MODEL` (test default `qwen2.5:3b`) and `HARNESS_EXAMINER_MODEL` (test default `llama3.2:3b`). These variables override the test choices too. Only `127.0.0.1` and `host.docker.internal` are accepted for `HARNESS_OLLAMA_HOST`, on port 11434.

The adapter checks [installed models](https://docs.ollama.com/api/tags) before each [chat call](https://docs.ollama.com/api/chat). Both tags must point to local weights with distinct digests and families. The examiner receives a fresh conversation without the draft. The builder handles repairs. The numeric path uses [structured outputs](https://docs.ollama.com/capabilities/structured-outputs) and checks three cases around the boundary. Full workflow generation uses JSON mode and requires separate validation on more complex orders.

The first line of each test runner gives its audit directory. Under `data/`, compare `model-calls/` with `ledger/` for model IDs, usage and outcomes. The local price is recorded as zero and excludes hardware and electricity. Model outputs can contain interview text. Keep those files private.

## OpenRouter free test

From the harness directory run `bash adapters/test-openrouter.sh`. With a local .env file, the launcher forwards only the two free keys and model names to the simulator. It rejects keys matching OPENROUTER_PAID_KEY. Without a file, the script prompts for the builder and examiner keys with echo disabled. It also accepts `OPENROUTER_FREE_BUILDER_KEY` and `OPENROUTER_FREE_EXAMINER_KEY` from a secret manager. Keep the paid Swan credential outside this environment. The script does not store keys on disk.

This test runs synthetic worlds locally and sends Copperline's synthetic workflow evidence to OpenRouter for inference. It uses `HARNESS_WORKFLOW_PROVIDER=openrouter-free` and defaults to `google/gemma-4-31b-it:free` and `z-ai/glm-5.3:free`. Override the two model IDs with `HARNESS_BUILDER_MODEL` and `HARNESS_EXAMINER_MODEL` if the [free catalog](https://openrouter.ai/collections/free-models/) changes. Use two distinct models supporting JSON responses.

The client restricts model IDs to explicit free variants, pins the OpenRouter endpoint and sets zero price ceilings. It checks the returned model and reported cost. A failed request, rate limit or unexpected charge stops the test. There is no paid fallback. The two keys separate roles and do not guarantee separate quotas. Never put real keys in chat, source files or audit logs.
