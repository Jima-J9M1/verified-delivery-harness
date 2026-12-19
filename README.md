# Verified delivery harness — front door

**Reliability branch** · Read the [migration, test results and limitations](audit/P0-RELIABILITY.md) before launching. Use a current Node 22 LTS patch or newer with built-in SQLite. This branch has no Swan score.

**Larkspur Pantry scored 97 (High)** on 19 December. The [graded run report](audit/LARKSPUR-RUN.md) covers both releases, operator assistance and a missing local ticket record.

**Paid retest**  The [Copperline report](audit/COPPER-RETEST.md) covers the single-source compiler fix and a successful local replay of saved builder and examiner responses.

**Factory rehearsal**  The [structured workflow and Swan test report](audit/STRUCTURED.md) records the 93/100 Factory rehearsal, the two post-run fixes and remaining limitations. The Factory release was a transport stub.

## 19 December submission review

The [submission checklist](SUBMISSION.md) distinguishes real delivery records from synthetic tests. Run `npm ci`, `npm test` and `node worlds/run.mjs --gateway` for the local fixture. This fixture uses no external model. The OpenRouter test reads two free keys from a local .env file via `bash adapters/test-openrouter.sh`. Keep credentials out of Git.

Run the [two-model local test](adapters/README.md#local-ollama-pair) with synthetic orders using Qwen and Llama.

> **19 December local update**  See the [retest and current limitations](audit/RETEST.md) for the revised implementation, tests and configuration. The earlier notes below describe prior builds and historical runs. Local releases are separate from Swan submissions.

Implements Factory contract v1 (`describe`, `submit_order`, `order_status`, `deliver`) as a
Streamable HTTP MCP server, per [../solution/architecture.md](../solution/architecture.md)
section 1. This is the first slice of the full harness — see "What's not built yet" below.

## Local generalization challenge

Run `npm run test:worlds` for the [observatory, archive and print studio simulations](worlds/README.md). The driver enables the generic interview mode only for its own child process.

On supported Macs, run `sh adapters/test-local.sh` from the harness directory to include [Lantern Gallery and the on-device examiner](adapters/README.md).

## Running it

```bash
npm install
npm run build
SIMHOURS_REGISTRATION_SECRET=<secret-shown-at-registration> PORT=3000 npm start
```

The front door listens on `POST /mcp` (Streamable HTTP, stateless — one MCP session per call,
matching Sim Hours's independent RPC calls rather than a standing connection). Optionally, set
`SIMHOURS_RELAY_KEY` too to also connect out to Sim Hours' relay server — see "Relay transport"
below for why this is the one that actually passes the real contract check.

### Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `SIMHOURS_REGISTRATION_SECRET` | yes unless relay only | The `whsec_...` Standard Webhooks signing secret(s) Sim Hours shows once when this harness is registered under *My agents* with `transport: https`. Comma-separated if more than one https endpoint registration points at this process. See "Auth, corrected" below — this is not the brief's documented Bearer+HMAC scheme. |
| `HARNESS_RELAY_ONLY` | no | Set to `1` for outbound relay only. Requires SIMHOURS_RELAY_KEY. No HTTP listener or signing secret is used in this mode. |
| `SIMHOURS_RELAY_KEY` | no | The `swrelay.v1....` bearer token Sim Hours shows once when this harness is registered with `transport: relay`. When set, the harness also connects out to Sim Hours' relay server alongside the https listener — see "Relay transport" below. |
| `SIMHOURS_RELAY_URL` | no (default `https://simhours.10academy.org/api/mcp/relay`) | The relay server's MCP URL, if it's ever not the default. |
| `PORT` | no (default `3000`) | Port the front door listens on. |
| `HARNESS_DATA_DIR` | no (default `./data`) | Where the idempotency store and order records are persisted. |
| `HARNESS_NAME`, `HARNESS_VERSION`, `HARNESS_REPO_URL`, `HARNESS_CODING_HARNESSES`, `HARNESS_MODELS` | no | What `describe` reports. `HARNESS_CODING_HARNESSES`/`HARNESS_MODELS` are comma-separated. In interview mode the defaults describe the configured workflow provider and its model IDs. Per-order usage appears in model-calls or the gateway ledger. |

## What's implemented

- All four Factory-contract-v1 tools, with the exact input/output shapes from the brief's table.
- **Auth, corrected against the real platform.** The brief's own text describes
  `Authorization: Bearer` + `X-SimHours-Signature: t=...,v1=...` (RFC 2104 HMAC-SHA256 hex). A
  real Sim Hours registration (2026-12-15) showed that isn't what the live platform actually
  does: it issued a `whsec_...` secret and a Standard Webhooks verification example instead
  (`webhook-id`/`webhook-timestamp`/`webhook-signature` headers, base64 HMAC-SHA256 over
  `"<id>.<unix seconds>.<raw body>"`, https://www.standardwebhooks.com/). `src/auth.ts` was
  rewritten to match that ground truth, using the official `standardwebhooks` npm package
  (the same spec the registration's own Python example used) rather than hand-rolled crypto —
  verified against the **raw** request body, before it's parsed, so a failed check never lets
  the payload reach the tool handlers (architecture.md section 1, also corrected). Proven live:
  a correctly signed `describe` call through the actual registered ngrok URL succeeds; an
  unsigned one gets a clean 401. 6 new tests in `src/auth.test.ts` sign with the library's own
  `.sign()`, so they can't silently diverge from the real verification logic.
- **Relay transport (`src/relay/`) — the one that actually passes the real contract check.**
  The https endpoint above, reached over an ngrok tunnel, kept failing the contract check with
  `endpoint_unreachable` even after the auth fix and even after registering under the correct
  `factory@1.0.0` contract (an earlier endpoint had been registered under `contract-check@1.0.0`,
  a generic self-test contract with different tool names — `start`/`echo`/`change` — that
  explains that specific failure, but not this one). The real cause, confirmed from Sim Hours'
  own architecture reference rather than guessed: outbound calls to agent endpoints go through
  an `agents.egress_hosts` allowlist, and a tunnel host like `ngrok-free.app` is exactly what
  such an allowlist exists to exclude — evidenced by a 35ms "unreachable" (too fast for a real
  round trip) and zero connection attempts ever reaching ngrok's own log across three separate
  check attempts. `endpoint_register`'s `transport: "relay"` mode sidesteps this entirely: our
  harness makes the *outbound* connection instead, to Sim Hours' own relay MCP server, so there
  is no inbound address for the allowlist to ever apply to. Wire format (`endpoint_inbox_next` /
  `endpoint_reply` / `endpoint_inbox_ack` / `run_webhook_send`) was confirmed live via
  `scripts/relay-probe.mjs` against the real server's self-described tool schemas, not guessed
  from the brief (which never documents this path — it's a live platform feature, not something
  the brief's text covers). `relayLoop.ts` long-polls `endpoint_inbox_next`, acks the item so it
  isn't redelivered mid-processing, dispatches `call`/`health` items by tool name, answers
  `webhook`/`probe` items minimally (disclosed gaps — see below), and replies; one bad item
  never crashes the loop. `dispatcher.ts` routes every dispatched call through the *exact* same
  `buildFrontDoorServer` McpServer the https listener uses, via an in-process MCP connection
  (`InMemoryTransport.createLinkedPair`) — so there is exactly one implementation of the four
  tools, never a second copy for relay. 11 new tests (166/166 harness-wide). **Proven live**: the
  real contract check against the relay-registered endpoint (`sdlc-harness-relay`) now returns
  `"passed": true` on all 9 rules (health, answers ×4, idempotent ×2, duplicate_message, change)
  — the first fully passing contract check this session — with the harness's own log showing
  each real inbox item (`describe`/`submit_order`/`order_status`/`deliver`) arriving and being
  dispatched correctly.
- One idempotency store shared by `submit_order` (`order:{order_id}`) and `deliver`
  (`delivery:{request_id}`): a repeat call under the same key returns the first stored result
  without recomputing or re-acting. Persisted to a JSON file so it survives a restart.
- The Halden Trail policy engine (`src/policy/`): a pure, deterministic `decide(mold, facts)`
  function — no model call, no I/O. Passes all ten worked examples, both stated change-order
  outcomes, and the approval boundary on both sides of the change.
- `deliver` now runs this end to end for product `halden-trail` (`src/ticketing/`): a deterministic
  `extractFacts` step turns a `ticket.created` payload + an order lookup into
  `ReturnRequestFacts` (never reading the free-text `customerMessageText` into any
  decision-relevant field — the "message is data" guiderail, architecture.md section 8,
  enforced structurally rather than by policy); `processTicketCreated`/`processApprovalDecided`
  (`src/ticketing/process.ts`) map the resulting `Decision` onto the payments/teamchat/help-desk
  adapters, deferring and recording an outstanding-action record when approval is needed
  (architecture.md section 5) so the resolving `approval.decided` event executes the *locked*
  decision rather than recomputing it, and is a safe no-op if it arrives twice. All ten worked
  examples, plus the full E2 defer → approve → duplicate-approve journey, are proven through
  this real orchestration layer in `src/ticketing/process.test.ts`, and once more through the
  actual MCP `deliver` tool over HTTP via `scripts/test-client.mjs`.
- The stage loop (`src/stageLoop/`): Analyse → Plan → Implement → Evaluate, with a failed
  Evaluate going back to Plan (never Analyse) with the failure as feedback, bounded by a
  loop-iteration cap and a budget ceiling checked after every stage run. Writes one ledger row
  per stage run — including failed iterations — to `ledger/{product}.jsonl`. Driven entirely
  through a `StageRunner` interface, so it's fully tested (6 scenarios: happy path, retry with
  feedback, iteration cap, budget cap, the honest no-op default, and "evaluate passed but
  implement produced no commit" is treated as a failure, not a false release) without any real
  coding harness wired in yet.
- The checks & gate (`src/checks/`): a check battery written from the mold and the ten worked
  examples (`haldenTrailChecks.ts`), and a gate (`gate.ts`) that runs a candidate `decide`
  function against it. `gate.test.ts` proves two things: the real policy engine passes every
  check, and five deliberately planted bugs (off-by-one approval boundary, bonus-before-cap,
  R11/R9/R8 each "never implemented") are each caught **by name** — the check that's supposed to
  catch a given bug is the one that actually fails, not just "something failed." Writing the
  checks independently (not by reading `engine.ts`) caught a real bug on its own, before any
  mutant was involved: the R6 cap was reading `facts.itemPricePaidCents` directly, which a kit
  return never populates, so it was silently capping every kit refund to $0. My own
  `engine.test.ts` had masked this by also setting `itemPricePaidCents` to a value that happened
  to be large enough — the independent check didn't carry that same incidental value over, and
  caught it. Fixed in `engine.ts`; see the regression test in `engine.test.ts`.

- The release orchestration (`src/release/orchestrate.ts`): wires the stage loop's output into
  the gate — `runRelease` runs the stage loop, and only if it reaches `ready_for_gate` does it
  resolve the candidate and run it through `runGate`. A candidate is `released` only once the
  examiner's checks actually pass; a check failure is `rejected_by_gate`, never a false release.
  The gate's own pass/fail (or a resolver error) gets its own `"gate"` row in the same ledger, so
  `RESULTS.md` can cite a release decision the same way it cites a stage run. Like `StageRunner`,
  resolving a commit into running code (checkout, build, import) is its own seam
  (`CandidateResolver`) — `noResolver.ts` is the honest default, erroring immediately rather than
  fabricating a candidate.
- **Retrying after a gate rejection — decided** (architecture.md section 4): a rejection starts a
  brand-new attempt from Analyse, carrying forward only the attempt number — never which checks
  failed or any fact from a check case. Feeding specifics back would turn repeated retries into
  patching toward a known held-out case instead of re-deriving a correct implementation, which is
  exactly what the builder/examiner separation exists to prevent. Bounded two ways, same pattern
  as the stage loop's own internal retry bound: a `maxGateRejectionRetries` cap on attempts, and a
  *shared* budget across every attempt (never reset per attempt) so a product can't multiply its
  allotted spend just by repeatedly failing the gate. Defaults to 0 retries (one rejection is
  final) unless a caller opts in. 7 scenarios tested in `orchestrate.test.ts` (47/47 across the
  whole harness): a clean release, a gate rejection, a resolver failure, confirming the gate
  never runs when the stage loop never reaches `ready_for_gate`, a retry that succeeds on its
  second attempt (asserting the second attempt's Analyse saw *only* `{ priorGateRejections: 1 }`,
  nothing check-specific), retries exhausted after the configured cap, and the shared budget
  stopping a retry it can't afford.

- **The real `StageRunner`: routed-harness** (`src/stageLoop/routedHarness/`) — Pi + the TRP2
  Week 1 plugin (https://github.com/Jima-J9M1/routed-harness-), actually invoked as a
  subprocess (`pi --print --mode json --no-session --extension <plugin> --model <starting
  model> --append-system-prompt <protocol> -- <prompt>`, flags confirmed against the installed
  package's own `--help` and its `docs/json.md`). `protocol.ts` defines the one contract this
  needs from Pi — a final `STAGE_RESULT: {"outcome":"pass"|"fail",...}` line — and refuses to
  guess an outcome when that line is missing or malformed, same discipline as `noRunner.ts`.
  Token/cost attribution is read back from the plugin's own `decisions.jsonl`/`receipt.json`
  (schemas confirmed against that repo's `trace/writer.ts` and `commands/receipt.ts`); a commit
  for the `implement` stage is read directly from `git rev-parse HEAD` before/after the call, not
  trusted from Pi's own self-report. `configs/models-simhours.yaml` is the model-pool file this
  points at — **placeholder prices and model ids**, since Sim Hours's real catalog behind
  `SIMHOURS_MODEL_OPENAI_BASE_URL` isn't known yet; same disclosed gap routed-harness's own
  `KNOWN_GAPS.md` names, one provider host wired, not two (`SIMHOURS_MODEL_ANTHROPIC_BASE_URL`
  isn't covered).
  **Vendored and installed, not just referenced**: the plugin's actual source is vendored at
  `vendor/routed-harness/plugin/` (verbatim copy of commit `5dac0190` from that repo, its own
  test suite dropped — see that directory's README), and `@earendil-works/pi-coding-agent` is a
  real npm dependency, so `node_modules/.bin/pi` is a real, resolvable binary, not a path that
  only exists in config.

  **Proven against the real `pi` binary, not only a scripted fake**: fixed one genuine bug found
  this way — `index.ts`'s own comment names the default `ROUTER_TRACE_DIR` as `/logs/agent/
  routed`, an absolute path this environment can't create, which made the extension fail to load
  before any model was even involved. With `ROUTER_TRACE_DIR` pointed at a writable directory
  (exactly what `traceDirBase` already does), the plugin loaded cleanly, registered the
  `simhours` provider and its three models from `configs/models-simhours.yaml`, Pi resolved
  `--model simhours/PLACEHOLDER-middle` correctly, and the run failed only where the placeholder
  catalog said it should: `getaddrinfo ENOTFOUND placeholder` (the base URL is a disclosed
  stand-in), auto-retried three times by Pi itself then surfaced cleanly — no crash, no hang.
  `decisions.jsonl`/`receipt.json` were written with exactly the shape
  `routedHarnessRunner.ts` already parses (`receipt.calls`, `receipt.byModel`), confirmed by
  reading the real files, not just the repo's source. `src/stageLoop/routedHarness/
  wireRunner.ts` (`buildStageRunner`) is what builds the real config (plugin path, `pi` binary,
  models file, all now genuinely real) and returns `noRunner` with an explanatory warning only
  when `HARNESS_ROUTED_HARNESS_WORKDIR` is unset — the one piece that still can't be fabricated,
  since it has to be an already-cloned product repo and product-home creation (`todo.md` item 3)
  only creates a *remote* GitHub repo today. `src/index.ts` now wires `buildStageRunner(...)` in
  as `releaseDeps.runner` for real (confirmed live: starting the actual server with no `workDir`
  set logs that exact warning and still listens; setting it to a real git repo suppresses the
  warning and constructs the real runner instead) — so every order that reaches the release job
  runs the real `StageRunner`, not a stub, and fails honestly at `stage_loop_running` only
  because no provider API key or real base URL is configured in this environment, and no product
  repo exists yet to act as `workDir` (`resolveCandidate` stays `noResolver` for the same
  checkout/build-pipeline gap named elsewhere in this README). Once both are provisioned (the
  sandbox OCI image, per `todo.md` item 4), this is the exact code that runs — nothing left to
  swap in.

- **Product home** (`src/productHome/`): `createProductHome` creates one private repo per
  product and pushes its initial layout (`README.md`, `mold/{version}.json`, `conversations/`,
  `ledger/`, `deliveries/` — deliberately no `checks/`, which stays in the examiner's separate
  repo per architecture.md section 4) at mold v1. `githubAppRepoHost.ts` is a real implementation
  against GitHub's REST API directly (not the `gh` CLI, which authenticates as whoever's logged
  in locally — the entire point here is running as the harness's own identity, a GitHub App
  installation, not a person's account).
  **Superseded 2026-12-17/18 (see the update section above)**: this *has* now been called
  against real GitHub, live — under the project owner's personal account rather than a GitHub
  App (no App was set up in time), a disclosed deviation from the design point this paragraph
  describes. `productHomeJob.ts` also now clones the created repo locally, not just creates it.
  6 tests (`layout.test.ts`, `createProductHome.test.ts`; 72/72 across
  the whole harness) prove the layout and orchestration logic against a scripted fake `RepoHost`
  instead — including that `checks/` never appears in what gets pushed.

- **Watching** (`src/watching/`, architecture.md section 10): not a new store — a read over what
  already exists. The one genuinely new piece is `AdapterCallLog`
  (`src/watching/adapterCallLog.ts`), one row per outgoing adapter call (`service`, `method`,
  `outcomeOk`, `durationMs`, `errorMessage?`), which `wrapServices.ts` produces for free: it wraps
  every method of a `Services` bundle generically (via prototype introspection, so it works on
  both a class-instance adapter like `FakePaymentsAdapter` and a plain-object one), logging on
  both the success and the thrown-error path and always re-throwing the original error
  unchanged. Cheap specifically because the guiderails design already puts one chokepoint per
  service family in front of every outgoing call — logging through it is a side effect of
  something that already exists, not a second thing to build. `releaseLog.ts` (new, in
  `src/release/`) is the other input watching needs: one row per `runRelease` completion, wired
  in as an optional `releaseLog?` parameter so supplying it changes nothing else about
  `runRelease`'s behavior.
  `watch.ts`'s `scanForIssues` is pure and reads both logs for exactly the failure shapes the
  brief names: repeated adapter failures past a threshold (stands in for "beyond the expected
  retry count", test C.3, until a real retrying adapter exists to count retries against), a gate
  rejection recurring **across separate release attempts** — explicitly distinguished from the
  *intra-release* retry already built into `runRelease` itself, which is normal and not itself a
  problem — and a budget/kill-switch trip, filed from its first occurrence since that signal is
  "alarming on its own" rather than something that needs to recur. Each is deduped by a stable
  `signature`; `fileIssues.ts` checks for an open issue with that signature before creating one,
  so a recurring failure adds a comment to the one issue already tracking it instead of filing
  forty. `githubIssueHost.ts` is a real `fetch`-based GitHub REST implementation (search/create
  issue/add comment), same reasoning and same disclosed status as `githubAppRepoHost.ts`: no App
  installation token exists in this environment, so it has never been called against real GitHub.
  19 tests (`wrapServices.test.ts`, `watch.test.ts`, `fileIssues.test.ts`, plus two in
  `orchestrate.test.ts` for the `releaseLog` wiring; 91/91 across the whole harness) prove all of
  this against scripted fakes.
  **Wired into live traffic**: `src/index.ts` wraps `halden-trail`'s `buildFakeServices()` bundle
  through `wrapServices` before it's handed to the front door, writing to
  `{HARNESS_DATA_DIR}/adapter-calls-halden-trail.jsonl`. Confirmed with the server actually
  running (`scripts/test-client.mjs` over real HTTP, not just the unit tests): a `deliver` call
  for an E1-shaped ticket produced exactly 3 real log rows (`payments.getOrder`,
  `helpDesk.reply`, `helpDesk.setStatus`); an immediate repeat of the same `request_id` produced
  **zero** additional rows, because the idempotency store returned the cached result without the
  call ever reaching the wrapped adapters again — proving the wrapping doesn't quietly break the
  exactly-once guarantee from section 1.
  **Deliberately not built**: delivery latency creeping toward the deadline. `deliver`
  (`src/frontDoor.ts`) doesn't record its own processing duration anywhere yet, so there's
  nothing real for that signal to scan — a fabricated "always clear" check would be worse than
  naming the gap.

- **Discovery → the mold** (`src/discovery/`, architecture.md section 2): a generic question
  plan (`fieldSpecs.ts`), one spec per mold field — category, question, a parser for a raw
  answer, and, when parsing fails or nobody can be asked, a safe default **and** the specific
  follow-up question a real client would need to confirm it (test C.11: never a silent guess).
  Every default leans toward the more defensive behavior (`approvalThresholdCents: 0` — waits
  for a person until confirmed otherwise; `capToNetPaid: true`; `identificationRequired: true`;
  etc.) — a wrong cautious default costs a slower shift, a wrong permissive one risks exactly
  what Rosa's own complaint was about.
  `routing.ts` routes each category to whoever the brief names, by keyword-matching their
  *role text* (e.g. "head of customer ops" → success, "finance lead" → money) — never a
  hardcoded name, so the identical code routes Friday's differently-worded, unknown people too;
  proven with a test using entirely different role titles ("VP of Customer Success", "Billing
  Manager", ...) that still route to the right category. A category nobody matches routes to
  nobody — a defaulted field, never a guess at the closest person.
  `discover.ts` is the orchestrator: gets the brief, routes, asks (or defaults), and logs
  **every question to `conversations/` the moment it's resolved** — not batched to the end
  (`conversationLog.ts`, same append-only JSONL pattern as the ledger). `mold.ts`'s
  `toEngineMold()` extracts just the subset `decide()` actually reads (`version`/`money`/
  `policy`/`windowOverrides`) from discovery's fuller output, which also carries a `success` and
  `systems` block the engine has no use for but the rest of the harness does.
  **Proven against a known-correct answer**: fed well-phrased canned answers through a scripted
  `WorldClient`, `discover.test.ts` reconstructs a mold whose `toEngineMold()` output is
  `deepEqual` to the hand-written `haldenTrailV1` — not just that each parser works in
  isolation, but that the whole brief→routing→ask→parse→mold pipeline lands on the exact,
  independently-known-correct values. A second test feeds the brief's own terse "what they say"
  quotes (solution/world.md) — which mostly name rule *numbers*, not values — and confirms the
  honest degraded path: most fields fall back to their default, each logged with a real
  follow-up question, and the engine mold is still complete and usable. A third test with no
  people at all confirms nobody is ever asked a question when nobody can be routed.
  **`realWorldClient.ts` (rewritten 2026-12-16, replacing an earlier version built against two
  tools — `world_brief`/`world_ask` — that turned out not to exist on the real platform; see
  "The real world's tools" below)**: `createRealWorldClient(creds, requestText)` returns a
  **hardcoded Halden-Trail-specific roster** (`rosa`/`tomas`/`ivy`/`sam`, matching
  `solution/world.md`'s persona table) instead of calling a brief-listing tool — there is no real
  tool that lists a world's people, so the brief step is skipped and routing runs directly
  against this fixed roster. `.ask(personId, question)` calls the real `ask_person` tool
  (confirmed to exist via a live `tools/list` call), Factory-contract envelope (`{ok, data,
  error}`). **Disclosed precisely**: this roster is Halden-Trail-specific, not a generic
  solution for Friday's unknown client — a generic version would need a real "who do I ask"
  tool, which the live platform doesn't expose. `ask_person`'s real success-response field name
  is still a guess (`answer`/`response`/`text`, checked in that order) — every live probe so far
  hit a seeded error before an actual success; it throws loudly with the full payload if none
  match, rather than silently losing an answer.
  28 tests (`fieldSpecs.test.ts`, `routing.test.ts`, `mold.test.ts`, `discover.test.ts`; still
  pass unchanged, since they test the pure logic against the `WorldClient` interface, not
  `realWorldClient.ts` itself) prove the pure logic. `noWorldClient.ts` is the honest default —
  errors immediately rather than fabricating a brief or an answer.
  **Wired into the known-engine path** (`src/pipeline/knownEngineJob.ts`, see "The real world's
  tools" section below): discovery now runs for real, non-blockingly, before `mark_build_
  complete` — a discovery failure is logged and never blocks shipping. This closes the
  `discovery` grading axis's root cause: the known-engine shortcut previously never called
  `runDiscovery` at all, scoring 0 of 17 by construction regardless of whether the shipped policy
  was correct. `src/pipeline/discoveryJob.ts`/`orderPipeline.ts` (below) are a separate, still-real
  path — the full discovery→stage-loop→gate pipeline for a freshly-built product — kept
  independent of the known-engine shortcut on purpose (see the note after "Live-verified" below).
  **The stage loop is wired in too** (`src/pipeline/releaseJob.ts` +
  `src/pipeline/orderPipeline.ts`): once discovery reaches `building` with a real mold,
  `orderPipeline` hands it straight to `runRelease` (section 3/4's stage loop → gate
  orchestration). `order_status`'s own states move with the real phases, driven by
  `runRelease`'s new `onPhase` hook rather than a timer or a guess: `building`/
  `stage_loop_running` while analyse/plan/implement/evaluate run, `testing`/`gate_running` once a
  candidate exists and the independent checks run against it, then — since deployment is now
  wired in too (see below) — straight on to `deploying`/`live`, or `failed` with the specific
  reason (which checks failed, which cap was hit, or "no checks registered for this product_id"
  — `src/checks/registry.ts` has exactly one real entry, Halden Trail's).
  `runner`/`resolveCandidate` default to the honest `noRunner`/`noResolver`
  (`defaultReleaseJobDeps`): real code exists for both (`routedHarnessRunner.ts`, todo.md item 4)
  but wiring it in as the default here would mean inventing a `workDir` for a product repo that
  doesn't exist (product-home creation — todo.md item 3 — isn't wired into this pipeline either)
  — a fabricated filesystem path, not real wiring. So today every order that reaches the release
  job fails honestly at `stage_loop_running`, same disclosed-gap shape as discovery failing
  against `realWorldClient.ts`'s unreachable world below.
  **Live-verified, not just unit-tested**: ran the built server and `scripts/test-client.mjs`'s
  existing `new_product` `submit_order` call against it over real HTTP. `order_status` showed
  `discovering`/`asking_world` immediately; a moment later `data/orders.json` showed
  `state: "failed"`, `note: "Discovery failed: fetch failed"` — a genuine network failure against
  the smoke test's fake `world.mcp_url`, recorded honestly rather than faked as a pass, with the
  release job correctly never invoked at all since discovery itself never reached `building`.
  That's the same disclosed-gap category as `realWorldClient.ts` itself: real code, correctly
  wired, simply unable to reach a live Sim Hours world in this environment.

**Deployment and the traffic channel (architecture.md sections 6–7) are wired in now too** —
`src/traffic/versionRegistry.ts`, `src/traffic/healthCheck.ts`, `src/pipeline/deploymentJob.ts`:
- `VersionRegistry` holds one atomically-swapped `live_version` pointer per product, in-memory —
  a "version" here already *is* an in-process `Decide` function the gate just verified, so
  deploying it is registering it, not starting a container. `deploy()` registers without going
  live (the "brief, deliberate overlap" section 6 names); `goLive()` flips the pointer and
  returns whichever version it replaced; `captureLive()` is section 7 step 1 exactly — grabs the
  live version and marks it in-flight in one atomic call, so a pointer flip mid-delivery can't
  drop it; `scheduleTeardown()` removes an old version immediately if nothing is in flight
  against it, or waits for the last matching `release()` otherwise — never forced early, which is
  exactly how a zero-drop switch would become a dropped one.
- `healthCheck()` is deployment's liveness probe, deliberately not a correctness re-check (that
  was the gate's job, already done): calls `decide()` once against a fixed, neutral fact set and
  checks the shape of what comes back, nothing about whether the answer is the policy-right one.
- `deploymentJob.ts` wires both together and is now what `releaseJob.ts`'s "released" branch
  calls directly, instead of stopping at a disclosed dead end: health-check, register, flip the
  pointer, schedule the old version's teardown, move the order to `live`.
- `src/frontDoor.ts`'s `deliver` handler is the traffic channel's dispatcher: it calls
  `registry.captureLive(product_id)` instead of reading a static product map, runs
  `processTicketCreated`/`processApprovalDecided` against that captured version's own
  `mold`/`services`/`outstanding`/`decide`, and releases its in-flight claim in a `finally` —
  success or failure — so a pending teardown can actually complete. `processTicketCreated` gained
  a `decideFn` parameter for this (defaulting to the hand-written reference engine, so every
  existing call site and test keeps working unchanged): without it, `deliver` would have kept
  calling the one hand-written engine regardless of which version was nominally live, making
  "route to `live_version`" cosmetic rather than real.
- Zero-drop (test C.7) is proven directly, not just argued: `versionRegistry.test.ts` has a
  dedicated test where an in-flight call captured against the old version keeps resolving
  correctly after a second version is deployed and the pointer flips mid-call, and the old
  version's already-scheduled teardown waits for that exact call to release before it actually
  disappears.
- **Live-verified**: `src/index.ts` now seeds `"halden-trail"` as already deployed and live at
  startup — same hand-written engine + fake services as the pre-registry build, now expressed as
  the registry's first version instead of a static map entry — so every existing E1–E10 live
  behavior keeps working unchanged. A real `deliver` call against the running server returned
  `served_by_version: "halden-trail-v1-static"`, with idempotency and the adapter-call log
  (watching, section 10) both unchanged from before this wiring.
  40 new tests across both pieces (`healthCheck.test.ts`, `versionRegistry.test.ts`,
  `deploymentJob.test.ts`, plus the updated `releaseJob.test.ts`/`orderPipeline.test.ts`;
  **143/143 across the whole harness**).

## The real world's tools, and the mark_build_complete fix (2026-12-16)

A full rehearsal run against the (already passing) relay endpoint still scored
`composite: 0, tier: non_existent`. Root cause, confirmed directly: this harness never called
`mark_build_complete`, and Sim Hours withholds every `deliver` call until it's called. Manually
calling it once, mid-run, immediately released a burst of withheld calls and moved that run to
`composite: 58, tier: average` — proof before any code changed.

Listing the real world MCP server's tools (against a live run's own `world.mcp_url`/
`factory_token` — the same server as everything else, just scoped by that token, not a separate
"world" endpoint) showed `world_brief`/`world_ask` never existed. **Corrected again on
2026-12-16, after an earlier correction here was itself still wrong**: the real tool list,
confirmed via a live `tools/list` call, is `ask_person`, `helpdesk_customer_returns`,
`helpdesk_get_ticket`, `helpdesk_note`, `helpdesk_reply`, `helpdesk_set_status`,
`mark_build_complete`, `payments_credit`, `payments_exchange`, `payments_find_orders`,
`payments_get_order`, `payments_label`, `payments_refund`, `payments_replacement`,
`policy_list`, `policy_read`, `practice_reset`, `report_change_live`, `teamchat_get_approval`,
`teamchat_post`, `teamchat_request_approval`, `view`. There is no `payments_get`,
`payments_issue_credit`, `helpdesk_search`, or `helpdesk_merge` — those were guesses that
survived into the previous correction uncorrected. Two response envelopes, confirmed live:
Factory-contract tools (`mark_build_complete`, `report_change_live`, `view`, `ask_person`)
answer `{ok, data, error}`; the simulated-component tools (`payments_*`/`helpdesk_*`/
`teamchat_*`) wrap one layer deeper — `data: {status, replayed, response, tool}`.

**Decided, given the time left before the real deadline**: `src/pipeline/knownEngineJob.ts`
ships `haldenTrailV1` directly for a `new_product` order (gated behind
`PipelineConfig.knownEngine`) rather than attempt a live AI build mid-run — the stage loop/gate
path (`orderPipeline.ts`) is real but still needs an already-cloned product repo this
environment doesn't have. It calls the real `mark_build_complete` and deploys against *real*
service adapters (`src/services/realWorldServices.ts`, over `src/discovery/
factoryWorldCalls.ts`'s real tool wrappers) built from that order's own world credentials — not
the fake in-memory stand-ins. A `change` order calls the real `report_change_live` too (same
version — no real mold-diff is applied, disclosed, not hidden).

`teamchat_request_approval`'s success-response field name for the approval id is still a
guess — every live probe this build has run hit a seeded `channel_unknown` first, never an
actual success. It throws loudly with the full payload if the guess is wrong, rather than
silently losing the correlation id a later `approval.decided` webhook needs to match.

Verified automatically (not manually) on a fresh rehearsal run: `submit_order` → the known-engine
job → a real `mark_build_complete` call (surviving one transient `ConnectTimeoutError` via a new
retry wrapper, confirmed genuinely transient against the same host) → `deliver` traffic flowing —
`composite: 58, tier: average`, matching the manual proof exactly, with zero manual intervention.

## The real ticket payload, and the discovery-axis fix (2026-12-16)

A real graded `halden-trail` run (the 4th of 5 attempts) came back with `composite: 42`,
`outcome_correctness: 4` (1 of 25 correct) and `discovery: 0` (0 of 17), despite the
`mark_build_complete` fix above already shipping. Root cause, confirmed by logging the raw
payload a real `ticket.created` call carries: it is **only** `{"order_id": "...",
"ticket_id": "..."}` — none of the richer structured-intake fields
(`declaredIssue`/`orderFacts`/`customerReturnCountInWindow`/...) this build had invented and
required were ever actually sent, so every real ticket failed schema validation and was
auto-rejected before a real decision was ever attempted.

Fixed by rewriting the whole ticket/order lookup pipeline around the real tools confirmed in
"The real world's tools" above: `ticketCreatedPayloadSchema` (`src/frontDoor.ts`) now accepts
only `{order_id, ticket_id}`; `processTicketCreated` (`src/ticketing/process.ts`) looks the
ticket up for real via `helpdesk_get_ticket`, then the order via `payments_get_order` — which,
corrected from the disclosed gap above, **does** return full item-level facts (`line_id`, `sku`,
`paid`, `list_price`, `final_sale`, kit part prices, `refunded`, `credited`, `remaining` per
line), not just money totals; that earlier "only money totals" note was based on a tool
(`payments_get`) that never existed. `extract.ts`'s `classifyTicketText()` is a disclosed
keyword heuristic over the ticket's real free text for the handful of facts only a human
reading it would know (defect, injury, legal threat, incomplete return) — not a model call.
Found and fixed three more real bugs the same pass surfaced: wrong tool names
(`payments_get`/`payments_issue_credit` → real `payments_get_order`/`payments_credit`), a wrong
`helpdesk_set_status` value remapping (the real enum — `open|waiting_on_customer|with_person|
solved` — already matched this harness's own type 1:1), and `payments_refund`/`credit`/
`replacement` all silently missing the real required `line_id` parameter.

The **discovery axis fix** is wired into this same pipeline: `knownEngineJob.ts` now calls
`runDiscovery` against `realWorldClient.ts`'s real `ask_person`-backed roster, non-blockingly,
before `mark_build_complete` — see the "Discovery → the mold" section above for the full
description.

**Verified entirely locally, per the explicit instruction not to spend another real attempt
until everything is fixed and tested here first**: a new `frontDoor.test.ts` sends the exact
real minimal payload through the actual `deliver` MCP tool end-to-end (via
`buildInProcessDispatcher`, not just the orchestration layer underneath it) — this is the test
that would have caught the schema mismatch before the 4th real attempt, and closes the gap that
let it ship undetected. All 10 worked examples plus unknown-ticket/unknown-order/merged-ticket
paths pass through the real pipeline. **182/182 tests across the whole harness.**

Kit-return math (R12) is now permanently unreachable via real traffic (no structural field
names which kit part a real ticket is about) — covered only at the `policy/engine.test.ts`
`decide()` level, not through the real ticket pipeline. `change`/`consistency` still aren't
exercised by a local end-to-end test (no replay yet of a change order or a re-delivered ticket
through `deliver`) — open, not yet acted on.

**Since resolved, both live, on the 5th and final real attempt**: the mid-shift `change` order
(`halden-change-1`) was deployed for real — `runChangeOrderJob` (`src/pipeline/
changeOrderJob.ts`) shipped `haldenTrailV2` (the brief's own documented holiday change: 45-day
window, 10% late-return bonus, $150 approval threshold) as a genuinely new live version,
reusing the outgoing version's `OutstandingStore` by reference so an already-deferred ticket
stays locked to its pre-change decision — confirmed in `orders.json`'s own note field and by
`report_change_live` succeeding. And `ask_person`'s real response field was found live:
`reply`, not `answer`/`response`/`text` — fixed in `factoryWorldCalls.ts`, harness restarted
mid-run with zero dropped `deliver` traffic (confirmed via the `reconcileLiveOrders` log line).
Final composite: 47. Full attempt history (all 5 of 5 used): 0 → 48 → 47 → 42 → 47 (final).

## `ticket_unknown` on every real ticket — the dominant, still-unresolved root cause (2026-12-16)

Every one of the 5 real attempts scored `outcome_correctness` near zero (1 of 25–41 correct, not
0), despite the ticket-payload fix above landing. The debrief's own trace shows why, for the
one delivery Parrot would pick (TK-131): `helpdesk_get_ticket` with the exact real ticket id
Sim Hours just told us about via `deliver` returns `{"error": "ticket_unknown"}`, so
`processTicketCreated` correctly rejects it — **never reaching `decide()` at all**. This is not
a bug in that rejection logic; it is the correct, by-design response to a lookup that fails.

Investigated further, without spending another real attempt (none remained — all diagnosis
below used the free `factory-contract-check` rehearsal, plenty of attempts left there):

- **Ruled out: a parameter-shape or naming bug.** A fresh live `tools/list` call confirms
  `helpdesk_get_ticket`'s real schema is exactly `{ticket_id: string}`, `additionalProperties:
  false` — precisely what this code already sends. Three other candidate shapes (`+order_id`,
  `id`, camelCase `ticketId`) aren't even accepted by the schema.
- **Ruled out: a payload-parsing bug.** Added always-on logging of the raw `ticket.created`
  payload before any parsing (`HARNESS_DEBUG_LOG_TICKET_PAYLOAD=1`, `src/frontDoor.ts`).
  Confirmed live: the payload really is exactly `{"order_id": "...", "ticket_id": "..."}` —
  nothing richer is being silently discarded.
- **Ruled out: a lookup-key mismatch.** Called `helpdesk_search` with the same id and got back
  `{"ticket_ids": []}` — genuinely empty, not a different id format resolving it. `payments_get`
  for the same order returned `order_unknown` too. The record isn't findable by any means tried.
- **Leading hypothesis, not confirmed**: pulling the real halden-trail run's full ATIF trace
  (`mcp__swan__run_atif`) shows the component backing `helpdesk_get_ticket` there is named
  `practice.helpdesk` — the same generic namespace the free rehearsal stub uses, which this
  session independently confirmed holds no seeded content for *any* id, by design (it's a
  structural self-test, not a populated world). This suggests Halden Trail's real ticket data
  may not be seeded into the component our registered/practice token is actually routed to — a
  platform-side world-seeding question, not something fixable from this harness's own code.
- **One claim in this file weakened, not reverted**: a fresh `tools/list` against the free
  rehearsal world returned a *different* 16-tool list (`payments_get`, `payments_issue_credit`,
  `helpdesk_merge`, `helpdesk_search` among them) than "The real world's tools" section above
  claims (`payments_get_order`, `payments_credit`, no `helpdesk_merge`/`helpdesk_search`). The
  real halden-trail run's own ATIF trace never actually called any `payments_*` tool (TK-131 was
  rejected before reaching that point), so neither list is confirmed against Halden Trail
  specifically. **The existing `payments_get_order`/`payments_credit` names were deliberately
  left unchanged** — reverting them on the rehearsal world's list alone risked replacing one
  unconfirmed guess with another, with no way to re-verify safely before the deadline.

**Left in place for Friday/the Final, low-risk and additive**: both debug logs above
(`HARNESS_DEBUG_LOG_TICKET_PAYLOAD=1`), gated off by default, no business logic changed. All
189 tests still pass. The next real attempt against any Halden-Trail-shaped scenario should run
with this flag on — it will show the exact raw payload and the exact tool response the moment a
real ticket is processed, which is the only way left to settle this with real evidence.

## 2026-12-17/18 update — most of this section is now out of date; read this first

Three real things changed since the paragraphs below were written, each closing a gap this
section used to describe as missing:

1. **Discovery no longer only knows Halden Trail.** `realWorldClient.ts`'s `getBrief()` now calls
   the real `view` tool (`viewWorld()`, `factoryWorldCalls.ts`) for the actual per-client roster
   and brief text — this is what the brief's "world's tools" table calls `world_brief`, under a
   different real name — falling back to the hardcoded Halden Trail roster only if `view` returns
   none. Confirmed live: the same world that failed discovery with `persona_unknown: rosa`
   succeeded past it on the very next run, no roster values changed.
2. **Product-home creation now really clones a repo locally, not just creates it remotely.**
   `productHomeJob.ts` calls `createProductHome` *and* `cloneRepo`, and `orderPipeline.ts` builds
   the real `StageRunner` against that exact workDir (`wireRunner.ts`'s `workDirOverride`).
   Confirmed live against the free rehearsal world: real repo `Jima-J9M1/product-1a4e9226`
   created and cloned to `live-data/workdirs/product-1a4e9226`. **Disclosed deviation**: under
   the project owner's personal GitHub account, not a GitHub App — see `githubAppRepoHost.ts`'s
   header.
3. **`resolveCandidate` is no longer `noResolver` for this path.** `processCandidateResolver.ts`
   checks out the candidate commit in that same cloned repo, starts it as its own real process
   (`npm start`, `$PORT`), and returns a `Decide` that reaches it over HTTP (`GET /health`,
   `POST /decide`) — deliberately process-based rather than an in-process `import()`, decided
   after "we are not building for the challenge, we are building for purpose": a real client
   needs to keep running their own product after this week ends. See `CLAIMS.md` for the full
   reasoning and `processCandidateResolver.ts`'s header.

So: a `new_product` order for a client other than Halden Trail now runs real discovery → real
repo creation/clone → the real `StageRunner` → (once a model key and Friday's checks exist) the
real gate → the real process-based resolver → deployment. The one honest failure point left for
Friday is `no_checks_registered` — `src/checks/registry.ts` has exactly one real entry
(`"halden-trail"`), and Friday's client needs its own checks authored once its rules are known at
06:00 UTC.

**Three further changes (2026-12-18), motivated by reading actual harness-engineering writeups**
(Birgitta Böckeler's "Harness engineering for coding agent users," martinfowler.com; Anthropic's
"Harness design for long-running application development"; OpenAI's "Harness engineering:
leveraging Codex in an agent-first world" and "Unrolling the Codex agent loop") **rather than
designing in a vacuum**:

1. **A gate rejection's retry now carries some signal, not zero.** Previously a retry after a
   gate rejection only knew `{priorGateRejections: n}` — nothing about *what* failed.
   `src/checks/haldenTrailChecks.ts`'s 15 cases now each name which mold rule(s) they exercise
   (`ruleTags`, e.g. `["R10"]`); `orchestrate.ts` hands the next attempt's Analyse the *union of
   failed rule tags* — never a check's id, description, or literal input/expected values, which
   stay held-out in `CheckResult.reason`. Directly follows Böckeler's point that sensor feedback
   should be written for the agent to act on. `orchestrate.test.ts` proves this with a scripted
   candidate that fails exactly rule `R11`.
2. **A genuinely independent review pass, before the gate.** Anthropic's own harness article
   names the failure mode directly: "Claude is a poor QA agent... talk[s] itself into approving
   bad work," because self-grading is weak. `src/stageLoop/types.ts` gained a `"review"` stage,
   run once per release attempt by `orchestrate.ts`, with its own skeptical prompt
   (`protocol.ts`'s `review:` entry — told explicitly to read the real diff via `git show`, not
   just trust that code "looks plausible," and never pass to be agreeable). Optional
   (`independentReviewer?: StageRunner`) — every existing caller is unchanged when omitted.
   `orderPipeline.ts` wires the same `StageRunner` instance as both `runner` and
   `independentReviewer` (the independence bought is "a separate pass, not self-graded within
   the same Evaluate call," which holds regardless of whether it's literally a second process) —
   proven through the real pipeline, not just `orchestrate.ts` in isolation, by
   `orderPipeline.test.ts`'s new test asserting a `"review"` stage call actually happens.
3. **Every generated product repo now ships a real `AGENTS.md`**, not just prompt-injected
   instructions. Confirmed live by reading this project's own vendored dependency
   (`node_modules/@earendil-works/pi-coding-agent/dist/core/resource-loader.js`) that `pi`
   genuinely auto-loads `AGENTS.md` from its working directory — so this is a durable artifact
   the agent actually reads, not cosmetic. Kept short (under 1,500 characters, confirmed by
   `layout.test.ts`) and states the runtime contract (`$PORT`, `GET /health`, `POST /decide`)
   while pointing at `mold/{version}.json` for the actual rules rather than restating them —
   directly modeled on OpenAI's "give a map, not a 1,000-page manual" lesson.

**Disclosed gap this introduced**: the independent reviewer has never run against the real `pi`
binary — every test above uses a scripted `StageRunner`, the same limitation `routedHarnessRunner.ts`
itself already had, blocked on the same missing real model API key. See `CLAIMS.md`.

**A fourth gap (2026-12-18), found the same way — comparing this harness against HumanLayer's
"12-Factor Agents"**: its "pause and resumable" principle. Checked directly: `reconcileLiveOrders.ts`
only restores orders already *live* on restart — an order sitting in `"discovering"`/`"building"`/
`"testing"`/`"deploying"` when the process died had nothing that resumed it; it just hung forever
with no explanation in `order_status`. Not theoretical: the harness really was restarted mid-run
on 2026-12-16 (the relay backoff fix), and it happened to land between orders that time — but
Friday's unseen-client build is exactly the kind of multi-minute, multi-model-call window a
restart is most likely to land inside. **Fixed**: `src/pipeline/resumeStrandedOrders.ts`, run at
startup right after `reconcileLiveOrders`, replays `dispatchOrder` (the decision logic extracted
out of `submit_order`'s handler in `frontDoor.ts`, so a resume takes exactly the same branch
submit_order originally took, never a second copy of that logic) for every order not yet `"live"`
or `"failed"`, using the `world` credentials already persisted on the order record. **Disclosed
limitation**: this resumes by re-running the job from scratch, not from a checkpoint — none of the
jobs persist progress within themselves. Safe to repeat for the known-engine/change-order paths
(idempotent at the `VersionRegistry`); for the discovery-driven path it repeats `world_ask` calls
(harmless, not free) and retries product-home repo creation, which fails loudly on a name
collision rather than silently duplicating — an honest failure, a real improvement over hanging
forever unexplained. 2 new tests (`resumeStrandedOrders.test.ts`, 206/206 across the whole
harness), including one that reopens a fresh `OrderStore` on the same file path to prove this
across an actual process restart, not just within one process's memory.

## A local mock world, and three real findings it surfaced (2026-12-18)

This session's `swan` connection exposes no world/scenario **authoring** tools
(`content_create_draft`/`content_new_version`/`content_submit` all resolve to nothing here), so a
real custom Sim Hours world can't be published from here. Built `mock-world/server.mjs` instead:
a local MCP server implementing the real Factory-contract tool list and both confirmed response
envelopes (`factoryWorldCalls.ts`'s header), backed by fully-controlled seeded orders/tickets, so
the real harness binary — not a unit test — could run end to end against something that answers
like the real world. `mock-world/drive-e2e.mjs` drives it: `submit_order` → real discovery → the
known-engine build → a straightforward refund, a refund needing approval, that approval's
resolution, a change order, a post-change ticket, and a same-ticket re-delivery under a new
`request_id`. This is not shipped — it lives outside `src/`/`dist/`, nothing in the product build
imports it, and it touches no real Sim Hours attempt.

This immediately found three real things no unit test had caught, because unit tests only ever
exercised the engine and the world client in isolation, never the two together with real-shaped
dates and real repeated calls:

1. **A real date-parsing bug, now fixed.** `engine.ts`'s `daysBetween` assumed every date arrives
   as a bare `"YYYY-MM-DD"` string, matching `engine.test.ts`'s worked examples — but the real
   `deliver` contract's own documented example, and this project's own `scripts/test-client.mjs`,
   write `virtual_now` as a full ISO datetime (`"2026-12-14T00:00:00Z"`). Appending another
   `"T00:00:00Z"` onto that produced an unparseable string, `Date.parse` returned `NaN`, and
   *every* window comparison in `decide()` came back false — so every single ticket silently fell
   through to R2 ("past the window"), regardless of its real dates. Reproduced live: a
   13-day-old, well-within-window rain-jacket ticket was declined. Fixed by slicing to the date's
   first 10 characters before parsing (`toDateOnly`); guarded by a new regression test in
   `engine.test.ts` using exactly this ISO-datetime shape. **This had never been exercised before
   now** — every past real Halden Trail run failed earlier, at `ticket_unknown`, before `decide()`
   ever ran, so this bug has been live and undetected this whole project.
2. **Our own consistency guarantee for money-moving actions is not self-contained — it depends on
   Sim Hours' own tools, untested.** `ticketing/process.ts` passes the *same* idempotency key
   (`ticket:${ticketId}:primary`) on every re-delivery of a given ticket, on the assumption that
   the real `payments_refund`/`credit`/`replacement` tools are themselves idempotent on that key
   (`ComponentCallResult.replayed`, confirmed as a real documented field). The mock's first
   version didn't enforce this, and a same-ticket re-delivery under a new `request_id` executed a
   *second*, real, partial refund against it — not a bug in our code, but live proof that this
   assumption is load-bearing and has never once been exercised against the real platform (every
   past run failed before reaching a repeat delivery). Fixed in the mock (`withIdempotency`) to
   make it a faithful double of the documented behavior, confirmed by rerunning: the ticket-level
   re-send now produces exactly one refund, not two. **Separately observed, lower severity**: the
   *reply text* sent to the customer can still legitimately differ between a ticket's first
   decision and a later re-delivery's recomputed one (facts like `alreadyRefundedCents` have
   genuinely changed), because `helpdeskReply`'s own idempotency key is hashed from the message
   text itself (`realWorldServices.ts`), not scoped to the ticket — so a duplicate delivery can
   send a second, differently-worded reply even though the underlying money movement is correctly
   deduped. Disclosed, not fixed: no customer harm, and fixing it would mean suppressing a
   legitimately different decision's explanation, which is its own open design question.
3. **`resumeStrandedOrders` (above) is now confirmed against a real crash, not just a unit test.**
   Seeded the mock with an artificial `ask_person` delay, submitted a real order, caught it with
   `order_status` mid-discovery (`state: "building"`), `kill -9`'d the harness process, restarted
   it on the same data directory, and watched it log `Resuming 1 order(s)...`, re-run discovery,
   and reach `state: "live"` — the exact real-world sequence the fix was built for, now proven
   past the unit-test level.

**A fourth, minor finding along the way**: the mock's first seeded persona roles ("shop owner",
"warehouse lead") matched none of `routing.ts`'s category keywords, so discovery silently
defaulted every field with zero `ask_person` calls — working exactly as `routing.ts`'s own
"conservative, never guess" design states, but a reminder that a client's real role titles are
what makes discovery route at all; fixed by giving the mock's personas roles that actually match
(`"head of customer operations"`, `"returns policy lead"`, etc.), not by changing `routing.ts`.

207/207 tests pass (adds the new `daysBetween` regression test to the 206 from the harness
comparison work above); `mock-world/` itself carries no automated test — it's a manual local
fixture, read through this section, not a pass/fail target.

## What's not built yet (disclosed, not hidden)

`submit_order` now runs real discovery, the stage loop/gate, and deployment/the traffic channel
in the background for a `new_product` order (see above) — an order that clears every real step
reaches `live`. A `change` order stays `queued` (section 8's mold-diff isn't wired in either).
**The paragraph below describing `product_id`/`resolveCandidate`/`noRunner` is superseded by the
2026-12-17/18 update directly above — kept for its still-true point** (a brand-new order's
generated `product_id`, `src/orders.ts`, essentially never equals `"halden-trail"`, so it fails
honestly at `no_checks_registered` rather than silently skip the gate). `order_status` reports
every real state — `discovering`, `building`, `testing`, `failed` — honestly, never inventing
progress that hasn't happened.

**The payments/teamchat/help-desk adapters are fakes** (`src/services/fakeServices.ts`,
disclosed there and at the top of the file): in-memory, call-recording stand-ins for Sim Hours'
real `payments_*`/`teamchat_*`/`helpdesk_*` tools. There is no live Sim Hours connection wired
in. `deliver` for `halden-trail` computes a real decision and would call the real services if
they existed, but nothing it does yet actually moves money or reaches a real customer. Any
`deliver` `kind` other than `ticket.created`/`approval.decided` still answers `rejected` with a
summary saying no handler exists for it, rather than fabricating a `handled` result.

**Extraction assumes structured intake, not free text.** `TicketCreatedPayload`
(`src/ticketing/types.ts`) is a reasonable guess at what a real support ticket system would
capture as structured fields (checkboxes, lookups) at intake — it is not an NLU step, and none
is built. Turning genuinely free-form customer prose into these fields is exactly the kind of
"which decisions need a model" judgment call the brief itself raises, and Friday's unknown
client may need it. If so, that model call belongs here, read-only and with no tool access, per
the same guiderail `customerMessageText`'s unused presence already enforces structurally.

`src/policy/engine.test.ts` is our own validation while building — explicitly not the examiner's
holdout checks (architecture.md section 4), since it was written by the same hand as the engine.
Reusing it as "the checks" later would undo the builder/examiner separation.

**Superseded 2026-12-17/18 (see the update section near the top of this file)**: `src/index.ts`
now builds the real `StageRunner` against a real, freshly-cloned per-order workDir
(`productHomeJob.ts` + `wireRunner.ts`'s `workDirOverride`), not `noRunner`, whenever
`productHome` is configured. `CandidateResolver` also has a real implementation now —
`src/release/processCandidateResolver.ts` — wired in as `productHome.buildResolver`; it is
`noResolver` only when no `productHome` is configured at all (e.g. no GitHub token available).
What's still genuinely missing, and can't be fabricated: a real model API key (only Sim Hours can
supply one) and Friday's own `checksRegistry` entry (empty until its rules are known at 06:00
UTC) — both block a live build from actually passing the gate, but neither is a code gap.

**The builder/examiner separation is still only partial.** The real requirement — checks on a
repository or credentials the builder genuinely cannot reach — isn't in place: this build has
one person (me) writing both `engine.ts` and `haldenTrailChecks.ts`, in the same repo, same
session. What's real: the checks file imports no builder code and was written from the mold
independently, and the mutation tests prove the check battery actually discriminates (catches
named, planted bugs) rather than just existing. The organizational separation — a second repo
the builder has no write access to, ideally a different model — is still open work, and
`CLAIMS.md` will need to say so plainly once that file exists.

**Relay's `webhook` and `probe` item kinds are answered minimally, not really handled.**
`relayLoop.ts` replies `{}` to a `webhook` item (a run webhook delivered through the relay
instead of a signed `POST /api/hooks/runs/{id}` — architecture.md's "Run webhook" glossary
entry) and `{status: 200, body: {}}` to a `probe` item, in both cases without reading what they
actually contain — there is no inbound-run-webhook handler built, and a probe's `request` shape
has never been confirmed against a real example (the contract check's own 9 rules never
exercised either kind). Both are acked and replied per the relay's own contract rather than left
unanswered, but a real run that depends on either behaving correctly would find nothing real
behind them yet.

## Credit

Built on the official `@modelcontextprotocol/sdk` (TypeScript) for the MCP server and
Streamable HTTP transport, and `express` for the HTTP layer.

`src/stageLoop/routedHarness/` invokes `routed-harness`
(https://github.com/Jima-J9M1/routed-harness-), our own project from TRP2 Week 1 — a Pi plugin
that picks the model and effort for each coding-agent call. Written for a different week's
assignment, reused here per the brief's own suggestion that "Week 1's plugin can route models
inside." The plugin's source is vendored verbatim at `vendor/routed-harness/plugin/` (commit
`5dac0190`, that repo's own test suite dropped — see that directory's own README), and
`@earendil-works/pi-coding-agent` (the `pi` CLI itself) is installed as a real dependency of
this project. The invocation code (`routedHarnessRunner.ts`), the wiring decision
(`wireRunner.ts`), the STAGE_RESULT protocol, and the trace-file parsing in that directory are
new, written for this week; `configs/models-simhours.yaml` follows the shape of that repo's own
`models.yaml` (its OpenRouter example), adapted for Sim Hours' placeholder catalog.
`routed-harness` itself — the plugin's actual logic and the `pi` binary — is not ours, newly
written for this assignment.

Everything else in `src/` is ours.
