import { buildWorkflow, handleWorkflow } from "./workflow/build.js";
import { dailySummary, recordDelivery } from "./traffic/records.js";
/**
 * Factory contract v1 — the front door's four tools, exactly as the brief's table specifies
 * them. Design: solution/architecture.md section 1.
 *
 * This file only implements the front door itself: auth happens one layer up (src/auth.ts,
 * src/server.ts), idempotency is this file's job (via the shared IdempotencyStore). `submit_order`
 * accepts and records an order, and — for a `new_product` order — kicks off the whole background
 * pipeline (src/pipeline/orderPipeline.ts: discovery, then the stage loop through the gate, then
 * deployment once the gate passes), never awaited inline, so the 10s response deadline holds
 * regardless of how long the world, the stage loop and deployment take.
 *
 * `deliver` is the traffic channel (architecture.md section 7): it captures whichever version
 * the VersionRegistry's live pointer names *at the moment this call starts* (never re-read
 * partway through), routes to that version's own policy engine/services/outstanding store, and
 * releases its in-flight claim on that version when done — which is what lets deployment
 * (section 6) safely tear an old version down only once every call still running against it has
 * finished. An unknown product_id (nothing has ever been deployed, or the registry's live
 * pointer was never flipped) or kind still answers honestly with `rejected` rather than
 * fabricating a decision.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { IdempotencyStore, deliveryKey, orderKey } from "./idempotency.js";
import { OrderStore, type OrderRecord } from "./orders.js";
import type { WorldClientFactory, WorldCredentials } from "./pipeline/discoveryJob.js";
import { runOrderPipeline } from "./pipeline/orderPipeline.js";
import type { ChecksRegistry, ReleaseJobDeps } from "./pipeline/releaseJob.js";
import type { ProductHomeDeps } from "./pipeline/productHomeJob.js";
import type { StageRunner } from "./stageLoop/types.js";
import type { CandidateResolver } from "./release/types.js";
import { knownEngineJobPaths, runKnownEngineJob, type KnownEngine } from "./pipeline/knownEngineJob.js";
import { runChangeOrderJob } from "./pipeline/changeOrderJob.js";
import { reportChangeLive } from "./discovery/factoryWorldCalls.js";
import { changePolicy } from "./policy/change.js";
import type { Services } from "./services/types.js";
import type { VersionRegistry } from "./traffic/versionRegistry.js";
import { processApprovalDecided, processTicketCreated } from "./ticketing/process.js";

// CORRECTED mid live-run: the real Factory contract's ticket.created payload is just this —
// confirmed live, not guessed — see ticketing/types.ts's header for the history.
const ticketCreatedPayloadSchema = z
  .object({
    order_id: z.string(),
    ticket_id: z.string(),
  })
  .transform((v) => ({ orderId: v.order_id, ticketId: v.ticket_id }));

const approvalDecidedPayloadSchema = z.object({
  approvalId: z.string(),
  decision: z.enum(["approved", "rejected"]),
  eventId: z.string(),
});

function fingerprint(kind: string, payload: unknown): string {
  const json = JSON.stringify([kind,payload], (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]]))
      : value);
  return createHash("sha256").update(json).digest("hex");
}

export interface FrontDoorConfig {
  name: string;
  version: string;
  repoUrl: string;
  harnesses: string[];
  models: string[];
}

const worldSchema = z.object({
  mcp_url: z.string(),
  factory_token: z.string(),
  app_token: z.string(),
  expires_at: z.string(),
});

const releaseSchema = z.object({
  product_id: z.string(),
  version: z.string(),
  repo_url: z.string(),
  commit_sha: z.string(),
  image_digest: z.string().optional(),
  notes: z.string().optional(),
});

export interface PipelineConfig {
  worldClientFactory: WorldClientFactory;
  dataDir: string;
  checksRegistry: ChecksRegistry;
  releaseDeps?: ReleaseJobDeps;
  registry: VersionRegistry;
  buildServicesForProduct: (productId: string) => Services;
  /**
   * When set, a `new_product` order whose client_name satisfies knownEngineClientMatch (default:
   * always true, if knownEngineClientMatch is omitted) ships this already-validated engine
   * directly (knownEngineJob.ts) instead of going through discovery/stage-loop/gate — the
   * decision made for Halden Trail, the Interim's one solved case (solution/architecture.md,
   * "ship the hand-built engine"). Any client_name knownEngineClientMatch doesn't match (e.g.
   * Friday's unseen client) falls through to the real discovery-driven path (runOrderPipeline)
   * below, same as if knownEngine were unset entirely.
   */
  knownEngine?: KnownEngine;
  /** Restricts knownEngine to matching clients only — see knownEngine's own doc comment. Omit to
   * match every client_name (this pipeline's pre-2026-12-17 behavior). */
  knownEngineClientMatch?: (clientName: string) => boolean;
  buildServicesForOrder?: (world: WorldCredentials, productId: string) => Services;
  /** Passed straight through to runOrderPipeline — see its own doc comment. */
  productHome?: ProductHomeDeps & {
    buildRunner: (workDir: string) => StageRunner;
    buildResolver: (workDir: string) => CandidateResolver;
  };
}

/**
 * The one place that decides which job actually builds/deploys an order — originally inline in
 * submit_order's handler below, extracted 2026-12-18 so resumeStrandedOrders.ts (run at startup,
 * for an order a process restart stranded mid-pipeline) replays the exact same decision
 * submit_order made, never a second, possibly-drifted copy of it. Takes an `OrderRecord` rather
 * than the live `submit_order` input so it works identically whether it's firing for the first
 * time (fresh `record.world` from this call) or resuming (persisted `record.world` from before
 * the restart) — see `orders.ts`'s own comment on why `world` is persisted on the record at all.
 */
export function dispatchOrder(record: OrderRecord, orders: OrderStore, pipeline: PipelineConfig): void {
  orders=orders.forRun(record.run_id);
  if (!record.world) {
    // Should never happen — world is always set at submit_order time — but an honest failure
    // here beats a crash deep inside a job that assumes it exists.
    orders.update(record.order_id, {
      state: "failed",
      stage: "dispatch_missing_world",
      note: "No world credentials were recorded for this order; it can't be dispatched.",
    });
    return;
  }
  const world = record.world;
  if (world.appToken !== undefined || process.env.HARNESS_WORKFLOW_MODE === "interview-v1") {
    void buildWorkflow(record,orders,pipeline.dataDir);
    return;
  }

  if (record.kind === "new_product") {
    const useKnownEngine = pipeline.knownEngine && (pipeline.knownEngineClientMatch?.(record.client_name) ?? true);
    if (useKnownEngine) {
      void runKnownEngineJob({
        orderId: record.order_id,
        productId: record.product_id,
        world,
        requestText: record.request_text,
        dataDir: pipeline.dataDir,
        engine: pipeline.knownEngine!,
        packageRelease: true,
        orders,
        registry: pipeline.registry,
        buildServicesForOrder: pipeline.buildServicesForOrder ?? ((_w, productId) => pipeline.buildServicesForProduct(productId)),
        paths: knownEngineJobPaths(pipeline.dataDir, record.product_id),
      }).catch((error) => {
        console.error(`Unhandled error in known-engine job for order ${record.order_id}:`, error);
      });
    } else {
      void runOrderPipeline({
        orderId: record.order_id,
        productId: record.product_id,
        clientName: record.client_name,
        virtualNow: record.virtual_now_at_submit,
        world,
        orders,
        worldClientFactory: pipeline.worldClientFactory,
        checksRegistry: pipeline.checksRegistry,
        dataDir: pipeline.dataDir,
        releaseDeps: pipeline.releaseDeps,
        registry: pipeline.registry,
        buildServicesForProduct: pipeline.buildServicesForOrder
          ? id => pipeline.buildServicesForOrder!(world, id) : pipeline.buildServicesForProduct,
        productHome: pipeline.productHome,
      }).catch((error) => {
        console.error(`Unhandled error in order pipeline for order ${record.order_id}:`, error);
      });
    }
  } else {
    const base = orders.all().find(o => o.kind === "new_product" &&
      (o.product_id === record.product_id || (o.order_id === record.product_id && o.run_id===record.run_id)));
    if (base?.activatedBy === record.order_id && base.activePolicy) {
      const version = base.activePolicy.version;
      void reportChangeLive(world, record.order_id, version).then(() => {
        orders.update(record.order_id, {state:"live",stage:"change_applied",note:"Restored " + version});
      }).catch(() => {
        orders.update(record.order_id, {state:"failed",stage:"active_but_reporting_failed",note:"Could not report " + version});
      });
      return;
    }
    const live = base && pipeline.registry.captureLive(base.product_id);
    const mold = live && changePolicy(live.mold, record.request_text);
    live?.release();
    if (!base || !mold || !pipeline.knownEngine || base.state !== "live" ||
        base.client_name.trim().toLowerCase() !== record.client_name.trim().toLowerCase() ||
        !pipeline.knownEngineClientMatch?.(base.client_name)) {
      orders.update(record.order_id, {state:"failed", stage:"unsupported_change",
        note:"No verified policy change matches the entire request for this live product."});
      return;
    }
    void runChangeOrderJob({
      orderId: record.order_id, productId: base.product_id, world, dataDir: pipeline.dataDir,
      newEngine: { moldVersion: mold.version, mold, decide: pipeline.knownEngine.decide },
      orders, registry: pipeline.registry,
    });
  }
}

export function buildFrontDoorServer(
  config: FrontDoorConfig,
  idempotency: IdempotencyStore,
  orders: OrderStore,
  pipeline: PipelineConfig,
): McpServer {
  const server = new McpServer({ name: config.name, version: config.version });

  server.registerTool(
    "describe",
    {
      title: "Describe this harness",
      description: "Identifies this harness and what it supports. Must answer within 5s.",
      outputSchema: {
        contract_version: z.literal("1"),
        name: z.string(),
        version: z.string(),
        repo_url: z.string(),
        harnesses: z.array(z.string()),
        models: z.array(z.string()),
      },
    },
    async () => {
      const structuredContent = {
        contract_version: "1" as const,
        name: config.name,
        version: config.version,
        repo_url: config.repoUrl,
        harnesses: config.harnesses,
        models: config.models,
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "submit_order",
    {
      title: "Submit an order",
      description:
        "Places a new-product or change order. The same order_id twice is one order. " +
        "Answers within 10s and works in the background.",
      inputSchema: {
        order_id: z.string(),
        run_id: z.string(),
        kind: z.enum(["new_product", "change"]),
        product_id: z.string().optional(),
        client_name: z.string(),
        request_text: z.string(),
        world: worldSchema,
        virtual_now: z.string(),
        model_gateway: z.unknown().optional(),
      },
      outputSchema: {
        accepted: z.boolean(),
        product_id: z.string(),
        message: z.string(),
      },
    },
    async (input) => {
      const structuredContent = await idempotency.getOrCompute(orderKey(input.run_id, input.order_id), async () => {
        // The Factory driver can reference the originating order instead of its product UUID.
        const target=input.kind==="change" && input.product_id
          ? orders.get(input.product_id,input.run_id) : undefined;
        const record = orders.create({
          order_id: input.order_id,
          run_id: input.run_id,
          kind: input.kind,
          product_id: target?.kind==="new_product" ? target.product_id : input.product_id,
          client_name: input.client_name,
          request_text: input.request_text,
          virtual_now: input.virtual_now,
          world: { mcpUrl: input.world.mcp_url, factoryToken: input.world.factory_token,
            ...(process.env.HARNESS_WORKFLOW_MODE==="interview-v1" ? {appToken:input.world.app_token} : {}) },
        });

        // Fired once, inside the idempotency guard, so a duplicate submit_order call never
        // restarts the pipeline. Never awaited here — submit_order must answer within 10s and
        // discovery's up to 60 world_ask calls, plus the stage loop afterward, can take far
        // longer. Errors are each job's own responsibility to record (discoveryJob/releaseJob
        // both catch everything and write "failed" to the order); dispatchOrder's own .catch
        // blocks are a last-resort guard against an unhandled rejection, not the real
        // error-handling path. See dispatchOrder's own doc comment for why this is a shared
        // function rather than inline here: resumeStrandedOrders.ts calls it too, after a
        // restart, for an order a process restart stranded mid-pipeline.
        dispatchOrder(record, orders, pipeline);

        return {
          accepted: true,
          product_id: record.product_id,
          message: record.note ?? "Order accepted.",
        };
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "order_status",
    {
      title: "Check an order's status",
      description: "Reports an order's current state. Answers within 5s.",
      inputSchema: {
        order_id: z.string(), run_id:z.string().optional(),
      },
      outputSchema: {
        state: z.enum(["queued", "discovering", "building", "testing", "deploying", "live", "failed"]),
        stage: z.string().optional(),
        note: z.string().optional(),
        release: releaseSchema.optional(),
      },
    },
    async (input) => {
      const record = orders.get(input.order_id,input.run_id);
      if(!record && input.run_id===undefined && orders.all().some(o=>o.order_id===input.order_id))
        return {isError:true,content:[{type:"text" as const,text:"Ambiguous order_id, supply run_id"}]};
      if (!record) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `Unknown order_id: ${input.order_id}` }],
        };
      }
      const structuredContent = {
        state: record.state,
        stage: record.stage,
        note: record.note,
        release: record.release,
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "deliver",
    {
      title: "Deliver a live request",
      description:
        "Routes a live delivery to the product's live version. The same request_id twice " +
        "returns the first result and changes nothing. Answers within the scenario's deadline.",
      inputSchema: {
        product_id: z.string(),
        request_id: z.string(),
        kind: z.string(),
        virtual_now: z.string(),
        payload: z.unknown(),
        // Not part of deliver's documented contract — only the relay transport supplies this
        // (relayLoop.ts, from the inbox item itself), so request_id can be scoped per run. See
        // idempotency.ts's deliveryKey for why.
        run_id: z.string().optional(),
      },
      outputSchema: {
        request_id: z.string(),
        status: z.enum(["handled", "deferred", "rejected"]),
        served_by_version: z.string().optional(),
        summary: z.string(),
      },
    },
    async (input) => {
      const started = performance.now();
      let captured: string | undefined;
      let replay = true;
      const owner = orders.all().find(o => o.kind === "new_product" && o.product_id === input.product_id)
        ?? orders.get(input.product_id,input.run_id);
      if(!owner && orders.all().some(o=>o.order_id===input.product_id))
        return {structuredContent:{request_id:input.request_id,status:"rejected" as const,summary:"Unknown or ambiguous run"},content:[]};
      const product = owner?.kind === "new_product" ? owner.product_id : input.product_id;
      const run = input.run_id ?? owner?.run_id;
      const key = deliveryKey(input.request_id, product, run);
      // Transport-only rehearsals consume no payload fields. Real workflows still
      // compare the entire payload to reject conflicting requests.
      const transportOnly=process.env.HARNESS_FACTORY_REHEARSAL==="1" && owner?.stage==="contract_stub"
        && owner.run_id===run && owner.workflow?.routes.length===0 && owner.workflow.version.startsWith("contract-stub-");
      const digest = fingerprint(input.kind, transportOnly ? null : input.payload);
      const serve = async () => {
        // Section 7 step 1: capture whichever version is live *right now* and hold that exact
        // reference for the whole call — never re-read partway through. release() in the
        // finally below is what lets deployment's teardown (section 6) know this call is done.
        replay = false;
        if (owner?.workflow) {
          const plan=owner.workflow;
          captured=product+"@"+plan.version;
          if (run!==owner.run_id) return {request_id:input.request_id,status:"rejected" as const,summary:"Wrong run"};
          if(process.env.HARNESS_SHIFT==="1" && owner.stage==="shift"){
            const reply=await (await import("./workflow/shift.js")).shiftDelivery(owner,input.kind,input.payload,input.virtual_now,input.request_id);
            return {request_id:input.request_id,served_by_version:captured,...reply};
          }
          const eventKey="event:"+JSON.stringify([run,product,input.kind,digest]);
          const result=await idempotency.getOrCompute(eventKey,async()=>({
            served_by_version:captured,...await handleWorkflow(owner,plan,input.kind,input.payload,idempotency)
          }), row=>row.status!=="rejected");
          return {request_id:input.request_id,...result};
        }
        const live = pipeline.registry.captureLive(product);
        captured = live?.versionId;
        if (!live) {
          return {
            request_id: input.request_id,
            status: "rejected" as const,
            summary: `No live version for product_id: ${input.product_id}`,
          };
        }

        try {
          if (input.kind === "ticket.created") {
            if (process.env.HARNESS_DEBUG_LOG_TICKET_PAYLOAD === "1") {
              console.error(`[debug] raw ticket.created payload (always) for ${input.request_id}: ${JSON.stringify(input.payload)}`);
            }
            const parsed = ticketCreatedPayloadSchema.safeParse(input.payload);
            if (!parsed.success) {
              if (process.env.HARNESS_DEBUG_LOG_TICKET_PAYLOAD === "1") {
                console.error(`[debug] raw ticket.created payload for ${input.request_id}: ${JSON.stringify(input.payload)}`);
              }
              return {
                request_id: input.request_id,
                status: "rejected" as const,
                summary: `Malformed ticket.created payload: ${parsed.error.message}`,
              };
            }
            const ticketKey = "ticket:" + JSON.stringify([product, run, parsed.data.ticketId]);
            const result = await idempotency.getOrCompute(ticketKey, async () => ({
              ...await processTicketCreated(
              parsed.data,
              input.virtual_now,
              live.mold,
              live.services,
              live.outstanding,
              live.decide,
              ),
              version: live.versionId,
            }), result => result.status !== "rejected");
            return {
              request_id: input.request_id,
              status: result.status,
              served_by_version: result.version,
              summary: result.summary,
            };
          }

          if (input.kind === "approval.decided") {
            const parsed = approvalDecidedPayloadSchema.safeParse(input.payload);
            if (!parsed.success) {
              return {
                request_id: input.request_id,
                status: "rejected" as const,
                summary: `Malformed approval.decided payload: ${parsed.error.message}`,
              };
            }
            const result = await processApprovalDecided(parsed.data, live.services, live.outstanding);
            return {
              request_id: input.request_id,
              status: result.status,
              served_by_version: live.versionId,
              summary: result.summary,
            };
          }

          if (input.kind === "schedule.daily" && z.object({}).strict().safeParse(input.payload).success) {
            const counts = dailySummary(pipeline.dataDir,product,run,input.virtual_now.slice(0,10));
            return {request_id:input.request_id,status:"handled" as const,served_by_version:live.versionId,
              summary:"Local delivery report " + JSON.stringify(counts)};
          }
          return {
            request_id: input.request_id,
            status: "rejected" as const,
            summary: `No handler built yet for kind "${input.kind}".`,
          };
        } finally {
          live.release();
        }
      };
      const record = (status:string, version?:string) => recordDelivery(pipeline.dataDir, {
        product, run, requestId:input.request_id, kind:input.kind, virtualTime:input.virtual_now,
        status, version:version ?? captured, elapsedMs:performance.now()-started, replay,
      });
      const stored = await idempotency.getOrCompute(key, async () => ({digest, result: await serve()}))
        .catch(error => {record("error"); throw error;});
      const structuredContent = stored.digest === digest ? stored.result : {
        request_id: input.request_id, status: "rejected" as const,
        summary: "Conflicting payload for an existing request ID.",
      };
      record(structuredContent.status, "served_by_version" in structuredContent ? structuredContent.served_by_version : undefined);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  return server;
}
