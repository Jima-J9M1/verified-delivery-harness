/**
 * Entrypoint: reads configuration from the environment and starts the front door on $PORT.
 * See README.md for the required environment variables.
 */

import { createApp } from "./server.js";
import { checksRegistry } from "./checks/registry.js";
import { createRealWorldClient } from "./discovery/realWorldClient.js";
import { buildFrontDoorServer, type FrontDoorConfig, type PipelineConfig } from "./frontDoor.js";
import { IdempotencyStore } from "./idempotency.js";
import { OrderStore } from "./orders.js";
import type { WorldClientFactory } from "./pipeline/discoveryJob.js";
import { reconcileLiveOrders } from "./pipeline/reconcileLiveOrders.js";
import { resumeStrandedOrders } from "./pipeline/resumeStrandedOrders.js";
import { decide as haldenTrailDecide } from "./policy/engine.js";
import { haldenTrailV1 } from "./policy/molds/haldenTrail.js";
import { buildInProcessDispatcher } from "./relay/dispatcher.js";
import { createRealRelayConnection } from "./relay/realRelayConnection.js";
import { runRelayLoop } from "./relay/relayLoop.js";
import { noResolver } from "./release/noResolver.js";
import type { Services } from "./services/types.js";
import { buildStageRunner } from "./stageLoop/routedHarness/wireRunner.js";
import { buildRealWorldServices } from "./services/realWorldServices.js";
import { createGithubAppRepoHost } from "./productHome/githubAppRepoHost.js";
import { cloneRepo } from "./productHome/cloneRepo.js";
import { createProcessCandidateResolver } from "./release/processCandidateResolver.js";
import { VersionRegistry } from "./traffic/versionRegistry.js";
import { AdapterCallLog } from "./watching/adapterCallLog.js";
import { wrapServices } from "./watching/wrapServices.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

const port = Number(process.env.PORT ?? "3000");
// The whsec_... Standard Webhooks signing secret(s) Sim Hours shows once at registration (see
// src/auth.ts's header comment for why this isn't the brief's documented Bearer+HMAC scheme).
// Comma-separated because more than one endpoint registration (e.g. contract-check and factory)
// can point at this same process, each with its own distinct secret.
const relayOnly = process.env.HARNESS_RELAY_ONLY === "1";
const relayKey = relayOnly ? requireEnv("SIMHOURS_RELAY_KEY") : process.env.SIMHOURS_RELAY_KEY;
const registrationSecrets = relayOnly ? [] : requireEnv("SIMHOURS_REGISTRATION_SECRET")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const dataDir = process.env.HARNESS_DATA_DIR ?? process.env.SIMHOURS_WORKDIR ?? "./data";

const idempotency = new IdempotencyStore(`${dataDir}/idempotency-store.json`);
const orders = new OrderStore(`${dataDir}/orders.json`);

// dist/index.js sits directly under the project root (vendor/, configs/, node_modules/ all
// live one level up from where this compiled file runs) — see tsconfig.json's outDir.
const harnessRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A production order must always supply its world-scoped adapter factory.
function buildServicesForProduct(_productId: string): Services {
  throw Error("Missing order-scoped service credentials");
}

// Only explicitly deployed products receive traffic.
const registry = new VersionRegistry();

const worldClientFactory: WorldClientFactory = (credentials) =>
  createRealWorldClient({ mcpUrl: credentials.mcpUrl, factoryToken: credentials.factoryToken });

// describe reports configured capabilities. Per-order calls are recorded separately.
const interviewMode=process.env.HARNESS_WORKFLOW_MODE==="interview-v1";
const workflowModels=["ollama","openai-compatible","openrouter-free"].includes(process.env.HARNESS_WORKFLOW_PROVIDER??"")
  ? [...new Set([process.env.HARNESS_BUILDER_MODEL,process.env.HARNESS_EXAMINER_MODEL]
      .filter((id):id is string=>!!id))]
  : process.env.HARNESS_LOCAL_MODEL_BIN ? ["Apple Foundation Models"] : [];
const frontDoorConfig: FrontDoorConfig = {
  name: process.env.HARNESS_NAME ?? "verified-delivery-harness",
  version: process.env.HARNESS_VERSION ?? "0.1.0",
  repoUrl: process.env.HARNESS_REPO_URL ?? "",
  harnesses: process.env.HARNESS_CODING_HARNESSES?.split(",") ?? (interviewMode?["interview-v1"]:["claude-code"]),
  models: process.env.HARNESS_MODELS?.split(",") ?? (interviewMode?workflowModels:["claude-sonnet-5-5"]),
};

const knownEngine = {
  moldVersion: haldenTrailV1.version,
  mold: haldenTrailV1,
  decide: haldenTrailDecide,
};
const knownEngineClientMatch = (clientName: string): boolean => clientName.trim().toLowerCase() === "halden trail";

// Remote repository creation requires an explicitly configured harness token.
const githubToken = process.env.HARNESS_GITHUB_TOKEN;
const githubOwner = process.env.HARNESS_GITHUB_OWNER ?? "Jima-J9M1";
if (!githubToken) {
  console.warn(
    "No GitHub token available (HARNESS_GITHUB_TOKEN unset): " +
      "product-home creation is disabled, so any new_product order that falls through to the " +
      "real pipeline (knownEngineClientMatch doesn't match) will fail honestly once it would " +
      "otherwise create a repo, rather than fabricate a workDir.",
  );
}
const productHome = githubToken
  ? {
      repoHost: createGithubAppRepoHost({ token: githubToken, ownerKind: "user" as const }),
      owner: githubOwner,
      workDirsRoot: `${dataDir}/workdirs`,
      cloneRepo: (opts: { url: string; destDir: string }) => cloneRepo({ ...opts, token: githubToken }),
      buildRunner: (workDir: string) => buildStageRunner({ env: process.env, harnessRoot, dataDir, workDirOverride: workDir }),
      buildResolver: (workDir: string) => createProcessCandidateResolver({ workDir }),
    }
  : undefined;

function buildServicesForOrder(world: { mcpUrl: string; factoryToken: string }, productId: string): Services {
  const adapterCallLog = new AdapterCallLog(`${dataDir}/adapter-calls-${productId}.jsonl`);
  return wrapServices(buildRealWorldServices(world), adapterCallLog, productId);
}

// Rebuilds the in-memory VersionRegistry from whatever the persisted OrderStore already says is
// live, before any traffic is accepted — see reconcileLiveOrders.ts's header for why this must
// run on every restart, not just the first boot.
reconcileLiveOrders({ orders, registry, engine: knownEngine, buildServicesForOrder, dataDir });

const budgetUsd = Number(process.env.SIMHOURS_BUDGET_USD ?? 5);
if (!Number.isFinite(budgetUsd) || budgetUsd < 0) throw Error("Invalid SIMHOURS_BUDGET_USD");
const pipelineConfig: PipelineConfig = {
  worldClientFactory,
  dataDir,
  checksRegistry,
  registry,
  buildServicesForProduct,
  knownEngine,
  knownEngineClientMatch,
  buildServicesForOrder,
  productHome,
  releaseDeps: {
    runner: buildStageRunner({ env: process.env, harnessRoot, dataDir }),
    resolveCandidate: noResolver,
    config: { maxLoopIterations: 4, budgetUsd },
  },
};

// Resumes any order a prior process exit stranded mid-pipeline (state not yet "live"/"failed")
// — see resumeStrandedOrders.ts's own header for why this must run on every restart, same
// reasoning as reconcileLiveOrders above it, found by comparing this harness against the
// "pause-and-resumable" principle in published harness-engineering writeups.
if(process.env.HARNESS_SHIFT==="1"){
  for(const o of orders.all())if(o.kind==="new_product" && o.stage==="shift" && o.workflow)
    await (await import("./workflow/shift.js")).restoreShift(o,dataDir);
}
const resumed = resumeStrandedOrders(orders, pipelineConfig);
if (resumed.length > 0) {
  console.log(
    `Resuming ${resumed.length} order(s) a prior process exit left stranded: ${resumed.map((r) => `${r.order_id} (${r.state})`).join(", ")}`,
  );
}

if (!relayOnly) {
  const app = createApp({
    auth: { secrets: registrationSecrets },
    frontDoor: frontDoorConfig,
    idempotency,
    orders,
    pipeline: pipelineConfig,
  });

  app.listen(port, () => {
    console.log(`Front door listening on port ${port} (POST /mcp)`);
  });
}

// Relay transport (architecture.md section 1, "Relay transport"): egress-allowlist-proof, unlike
// https transport over a tunnel host — see that section for why. Runs alongside the HTTP
// listener above, sharing the exact same idempotency/orders/registry state, driven by its own
// McpServer instance wired to the same config via buildFrontDoorServer (the in-process dispatcher
// just needs *a* server instance — a fresh one per relay-enabled process is fine, since McpServer
// itself holds no state between requests).
//
// Connecting is retried with backoff in the background, never awaited at startup: a transient
// network blip reaching simhours.10academy.org must never crash the https listener above (it did
// once, 2026-12-16, before this retry loop existed — a top-level `await createRealRelayConnection`
// let an ordinary connect timeout take the whole process down instead of just delaying relay).
if (relayKey) {
  const relayUrl = process.env.SIMHOURS_RELAY_URL ?? "https://simhours.10academy.org/api/mcp/relay";
  void (async () => {
    const relayServer = buildFrontDoorServer(frontDoorConfig, idempotency, orders, pipelineConfig);
    const dispatch = await buildInProcessDispatcher(relayServer);
    let backoffMs = 1000;
    for (;;) {
      try {
        // Two independent connections, not two polls sharing one: tried sharing a single
        // connection first and it made things worse (2026-12-16 live contract check — one
        // shared session serialized the two concurrent inboxNext calls, so describe/order_status
        // started missing their own deadlines). Each connection is its own MCP client/transport,
        // so the two long-polls never contend for the same session.
        const [connA, connB] = await Promise.all([
          createRealRelayConnection({ relayUrl, relayKey }),
          createRealRelayConnection({ relayUrl, relayKey }),
        ]);
        console.log(`Relay transport connected to ${relayUrl} (2 independent pollers)`);
        const loopOpts = {
          waitS: process.env.HARNESS_SHIFT === "1" ? 2 : 5,
          onItem: (item: { kind: string; tool?: string; type?: string; message_id: string }) =>
            console.log(`[relay] ${item.kind} ${item.tool ?? item.type ?? ""} (${item.message_id})`),
          onError: (error: unknown, item?: { message_id: string }) =>
            console.error(`[relay] error${item ? ` on ${item.message_id}` : ""}:`, error),
        };
        await Promise.all([
          runRelayLoop(connA, dispatch, loopOpts),
          runRelayLoop(connB, dispatch, loopOpts),
        ]);
        return; // runRelayLoop only returns if its AbortSignal fires; nothing sets one today.
      } catch (error) {
        console.error(`[relay] connect failed, retrying in ${backoffMs}ms:`, error);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
  })();
} else {
  console.log("SIMHOURS_RELAY_KEY not set: relay transport disabled, https listener only.");
}
