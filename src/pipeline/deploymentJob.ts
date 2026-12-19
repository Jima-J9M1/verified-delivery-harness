/**
 * The background job that takes over once the gate releases a candidate: architecture.md
 * section 6's three deployment steps, then handing the live pointer to the traffic channel
 * (section 7). This is the piece that turns `runReleaseJob`'s "released" outcome into something
 * `deliver` can actually route to, rather than a dead end at `deploying`.
 *
 * `order_status` moves `deploying`/`health_check_running` → `live`/`serving_traffic` on success,
 * or `failed`/`health_check_failed` if the candidate doesn't even pass the liveness probe (never
 * a re-run of policy correctness — that's the gate's job, already done before this runs).
 *
 * Deploying here means registering the resolved `Decide` in the in-process VersionRegistry
 * (src/traffic/versionRegistry.ts) and flipping its live pointer. What `Decide` actually *is*
 * depends on the path: the known-engine path's `Decide` is a plain in-process function
 * (haldenTrailDecide); the real pipeline's `Decide` (processCandidateResolver.ts, decided
 * 2026-12-17/18) is a closure that reaches an already-running, separately-started real process
 * over HTTP — this job itself doesn't care which, since either shape already satisfies `Decide`.
 * A fresh Services bundle + OutstandingStore is built for the new version rather than reusing an
 * existing product's, so two different products (or two versions of one, across the overlap
 * window) never share fake-adapter state.
 */

import type { Decide, Mold } from "../policy/types.js";
import type { Services } from "../services/types.js";
import { healthCheck } from "../traffic/healthCheck.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import { OutstandingStore } from "../ticketing/outstanding.js";
import type { OrderStore } from "../orders.js";

export interface DeploymentJobPaths {
  outstandingPath: string;
}

export function deploymentJobPaths(dataDir: string, productId: string, versionId: string): DeploymentJobPaths {
  return {
    outstandingPath: `${dataDir}/outstanding-${productId}-${versionId}.json`,
  };
}

export async function runDeploymentJob(opts: {
  orderId: string;
  productId: string;
  moldVersion: string;
  mold: Mold;
  decide: Decide;
  commit: string;
  orders: OrderStore;
  registry: VersionRegistry;
  buildServicesForProduct: (productId: string) => Services;
  paths: DeploymentJobPaths;
}): Promise<void> {
  const { orderId, productId, moldVersion, mold, decide, commit, orders, registry, buildServicesForProduct, paths } =
    opts;

  orders.update(orderId, {
    state: "deploying",
    stage: "health_check_running",
    note: "Starting the released candidate and health-checking it before any traffic (architecture.md section 6).",
  });

  const health = await healthCheck(decide, mold);
  if (!health.healthy) {
    orders.update(orderId, {
      state: "failed",
      stage: "health_check_failed",
      note: `Health check failed, never reached traffic: ${health.reason}`,
    });
    return;
  }

  const versionId = `${productId}@${moldVersion}:${commit.slice(0, 8)}`;
  registry.deploy(productId, {
    versionId,
    moldVersion,
    mold,
    decide,
    services: buildServicesForProduct(productId),
    outstanding: new OutstandingStore(paths.outstandingPath),
  });

  const previousLiveVersionId = registry.goLive(productId, versionId);
  if (previousLiveVersionId) {
    // Section 6's teardown rule: only once the pointer has moved off it AND its in-flight calls
    // (tracked by the traffic channel's captureLive/release — section 7) have finished. Never
    // forced here regardless of what's still running against it.
    registry.scheduleTeardown(productId, previousLiveVersionId);
  }

  orders.update(orderId, {
    state: "live",
    stage: "serving_traffic",
    note: `Version ${versionId} is now live and serving deliver traffic for product_id "${productId}".`,
    release: {
      product_id: productId,
      version: moldVersion,
      repo_url: "",
      commit_sha: commit,
    },
  });
}
