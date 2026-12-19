# Design

**Larkspur Pantry scored 97 (High)** on 19 December. The [graded run report](audit/LARKSPUR-RUN.md) covers both releases, operator assistance and a missing local ticket record.

With `HARNESS_SHIFT=1`, the harness loads trusted operator-provided modules from the work directory under `shift/`. Each module (`v1.mjs`, then `v2.mjs`) needs a matching SHA-256 digest in its adjacent `.ready` file. Use a fresh, private work directory per run. The modules execute in process. Only the product bundle contains the client policy.

**Factory rehearsal**  The [structured workflow and Swan test report](audit/STRUCTURED.md) records the 93/100 Factory rehearsal, the two post-run fixes and remaining limitations. The Factory release was a transport stub.

## 19 December submission review

The interview workflow validates a model draft against discovered tools and staff answers. A separate examiner receives the evidence without the draft. A fresh process evaluates the committed module. A failed comparison can trigger one repair against the fixed examination. A syntax error blocks release before examination. See `src/workflow/build.ts`, `portable.ts` and `commitGate.ts`.

> **19 December local update**  See the [retest and current limitations](audit/RETEST.md) for the revised implementation, tests and configuration. The earlier notes below describe prior builds and historical runs. Local releases are separate from Swan submissions.

Full detail and rationale: [solution/architecture.md](../solution/architecture.md) (11 sections,
written before implementation) and [solution/test-cases.md](../solution/test-cases.md) (the cases
this design is checked against). This file is the 1-2 page version the brief asks for.

## Front door

A single MCP server (`src/frontDoor.ts`) implementing Factory contract v1: `describe`,
`submit_order`, `order_status`, `deliver`. Every inbound call is checked against
`Authorization: Bearer <registration secret>` and the `X-SimHours-Signature` HMAC (`src/auth.ts`)
before anything else runs, so an unsigned or stale call never reaches order/decision logic. The
front door is reachable two ways: a plain `https` listener, and a `relay` transport
(`src/relay/`) that polls Sim Hours' own relay endpoint instead of accepting inbound connections —
added because Sim Hours' real egress allowlist rejects tunnel hosts (ngrok, Cloudflare quick
tunnels), which an `https`-only design would have silently failed on. `submit_order` and `deliver`
are both idempotent by `(order_id | request_id, run_id)` (`src/idempotency.ts`), scoped per run so
a key can't collide across two different Sim Hours runs. `submit_order`'s own decision of which
job builds an order is `dispatchOrder` (also in `frontDoor.ts`) — pulled out as its own function,
2026-12-18, so `resumeStrandedOrders.ts` can replay the identical decision at startup for any
order a prior process exit left mid-pipeline (checked directly: only already-*live* orders were
being restored before this; see that file's header for the HumanLayer "12-Factor Agents"
principle — pause-and-resumable — that this closes).

## Discovery and the mold

`submit_order` triggers discovery (`src/discovery/`) before anything is built: `world_ask` against
the client's named people, turned into typed `MoldField` answers (`fieldSpecs.ts`), with an
explicit default-and-mark path for anything nobody answers (`mold.ts`) — the brief's own framing
that every default is a decision the client should get a chance to confirm. The **mold** is the
versioned, inspectable source a product is built from: what it does, its rules, the services it
uses, and why. For Halden Trail specifically (the Interim's solved case), discovery results in
`haldenTrailV1`/`haldenTrailV2` (`src/pipeline/haldenTrail/mold.ts`), hand-validated against all
ten of the brief's worked examples (`src/policy/engine.test.ts`) rather than built live — a
disclosed, deliberate shortcut for the one case the brief solves in full (see README's "the
known-engine decision"). Friday's unseen client cannot use that shortcut: its mold has to come from
real discovery answers, and its code from the stage loop below, not from a hand-written engine.

## Stages, routing, and why

A product moves through stages — analyse, plan, implement, evaluate — each routed to a coding
harness and a model (`src/stageLoop/loop.ts`, `types.ts`). A fifth stage, **review**, runs once
per release attempt, outside this loop (`src/release/orchestrate.ts`, after the loop reaches
`ready_for_gate`, before the deterministic gate) — added 2026-12-18 after comparing this harness
against the published harness-engineering literature (Böckeler; Anthropic's harness-design
article), both of which name the same bias: Evaluate is self-graded by the same agent that wrote
the code, and a narrow behavioral gate doesn't catch code quality or security issues the mold
never encoded. `independentReviewer` is optional (every existing caller omits it, unchanged
behavior); when configured, it's a genuinely separate pass with its own prompt
(`protocol.ts`'s review instructions) and its own ledger rows. The real router is
`routed-harness` (vendored at `vendor/routed-harness/`, a Pi plugin from a prior project), wired
through `src/stageLoop/routedHarness/wireRunner.ts`. Every stage run — including a failed iteration
and the gate's own row — is appended to `ledger/{product}.jsonl` (`src/stageLoop/ledger.ts`):
product, stage, harness, model, tokens, cost, time, outcome, commit. This is the thing a cost or
outcome claim in `RESULTS.md` has to cite, not a summary of it. Product-home creation
(`src/pipeline/productHomeJob.ts`) now creates the real GitHub repo *and* clones it locally per
order, and the real `StageRunner` is built fresh against that exact workDir
(`wireRunner.ts`'s `workDirOverride`) — confirmed live for a non-Halden-Trail order. **Known gap,
disclosed**: no stage run has yet completed with a real model key behind it (only Sim Hours can
supply one), and Friday's `checksRegistry` entry is empty until Friday's rules exist at 06:00 UTC —
both still block a live build from actually passing the gate, but neither is a code gap.

## Checks and the gate — kept from the builders

Checks are written from the client's disclosed rules by an examiner that is not the building
agent, and held where the builder has no read access: a separate registry
(`src/checks/registry.ts`) keyed by product, never passed into the stage loop's own context. The
gate (`src/checks/gate.ts`) releases a version only when every check in that product's registry
passes — a release with zero registered checks is refused, not silently approved, so "no checks
written yet" fails closed. For Halden Trail, the registry holds one real entry, derived from rules
R1-R12 and validated against the ten worked examples plus the edge cases in
`solution/test-cases.md` (sections A-C). Friday's registry is empty until Friday's rules exist —
the gate's fail-closed default is what keeps that from becoming a silent pass.

**A gate rejection's retry now carries some signal, revised 2026-12-18.** Each `CheckCase` names
which mold rule(s) it exercises (`ruleTags`, e.g. `["R10"]`); on rejection, orchestrate.ts hands
the *union of failed rule tags* to the next attempt's Analyse — never a check's id, description,
or `reason` string, which still carry literal input/expected values. This followed directly from
Böckeler's finding that sensor feedback should be written for the agent to act on (a retry with
zero signal is weaker than one with some), while keeping the held-out property the original
all-or-nothing policy existed to protect: a rule category is not enough to reverse-engineer a
check's literal test data from.

## Deployment and the traffic channel

A released version's `Decide` comes from one of two places: Halden Trail's known engine is a
plain in-process function; Friday's client goes through `src/release/processCandidateResolver.ts`,
which checks out the gate's candidate commit in the order's real cloned repo, starts it as its
own real process (`npm start`, `$PORT`), and talks to it over HTTP (`GET /health`, `POST
/decide`) — chosen deliberately over importing a function into this process, because a real
client needs to be able to keep running their own product after this week ends, not depend on
living inside this harness. Either shape is deployed and health-checked the same way
(`src/traffic/versionRegistry.ts`, `healthCheck.ts`); the registry tracks exactly one *live*
version per product at a time. The
traffic channel is the front door's own `deliver` tool: it captures whichever version is live at
the instant a request arrives (`captureLive`) and holds that exact reference for the whole call,
so a version switch mid-call never reads a version that changed underneath it. Idempotent
`deliver` replies are served from `idempotency.ts`, keyed by `(request_id, run_id)` — a repeat
returns the first result and triggers no second side effect.

## Change while live

A `change`-kind order (`src/pipeline/changeOrderJob.ts`) builds and gates the change behind the
same checks as a new product, then deploys it as a genuinely new live version — `captureLive`'s
reference-holding is what guarantees a ticket already mid-flight under the old version finishes
under the old version's rules, while a ticket arriving after the switch gets the new one. Proven
live for Halden Trail's documented change order (45-day holiday window, 10% late-return bonus,
$150 approval threshold): the change deployed correctly, and a ticket deferred for approval under
v1 paid out its pre-change amount after v2 went live (see README's change-order section).
`report_change_live` is called once the new version is confirmed healthy and serving.
