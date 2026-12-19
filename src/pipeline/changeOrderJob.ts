import { packagePolicy } from "../release/packagePolicy.js";
/**
 * The known-engine path's `change` order handler. Halden Trail's mid-shift change order is
 * fully specified by the brief (45-day window for Nov15-Dec31 deliveries, 10% bonus on
 * late-return credit, approval threshold $150 instead of $250) and already lives, validated
 * against the brief's own stated post-change outcomes, as `haldenTrailV2`
 * (src/policy/molds/haldenTrail.ts). This deploys that mold as a genuinely new live version —
 * not the "report the same version, no real change" placeholder this build shipped earlier —
 * the same disclosed-shortcut shape as knownEngineJob.ts: a real, already-validated asset for
 * *this* scenario, not a generic mold-diff engine for Friday's unknown client.
 *
 * Reuses the outgoing version's `services`/`outstanding` by reference (not re-read from disk) —
 * section 5's "a ticket already decided executes its locked decision, never re-run" falls out
 * for free this way, since it is the literal same OutstandingStore instance, not a second one
 * racing to read the same file.
 */

import type { OrderStore } from "../orders.js";
import type { VersionRegistry } from "../traffic/versionRegistry.js";
import { type WorldCredentials, reportChangeLive } from "../discovery/factoryWorldCalls.js";
import type { KnownEngine } from "./knownEngineJob.js";

export interface RunChangeOrderJobDeps {
  reportChangeLive: typeof reportChangeLive;
}

export const defaultRunChangeOrderJobDeps: RunChangeOrderJobDeps = { reportChangeLive };

export async function runChangeOrderJob(opts: {
  orderId: string;
  productId: string;
  world: WorldCredentials;
  newEngine: KnownEngine;
  orders: OrderStore;
  registry: VersionRegistry;
  dataDir?: string;
  deps?: RunChangeOrderJobDeps;
}): Promise<void> {
  const { orderId, productId, world, newEngine, orders, registry } = opts;
  const deps = opts.deps ?? defaultRunChangeOrderJobDeps;

  try {
    // Capture-then-immediately-release: no await between the two, so nothing can flip the
    // pointer or tear the version down in between (same single-threaded guarantee
    // VersionRegistry's own header relies on). This is only to read out services/outstanding by
    // reference, not to hold a real delivery in flight.
    const outgoing = registry.captureLive(productId);
    if (!outgoing) {
      orders.update(orderId, {
        state: "failed",
        stage: "change_order_no_live_version",
        note: `No live version for product_id "${productId}" — can't apply a change order to a product that was never deployed.`,
      });
      return;
    }
    const { services, outstanding } = outgoing;
    outgoing.release();

    const newVersionId = `${productId}@${newEngine.moldVersion}`;
    const version = { versionId: newVersionId, moldVersion: newEngine.moldVersion,
      mold: newEngine.mold, decide: newEngine.decide, services, outstanding };
    const base = orders.all().find(o => o.kind === "new_product" && o.product_id === productId);
    const release = opts.dataDir
      ? await packagePolicy(opts.dataDir, orders.get(orderId)!, productId, newEngine)
      : undefined;
    if (registry.liveVersionId(productId) !== outgoing.versionId) throw Error("Stale policy revision");
    if (release) orders.update(orderId, {release});
    const routes = [productId];
    if (base && base.order_id !== productId && registry.liveVersionId(base.order_id) === outgoing.versionId) {
      routes.push(base.order_id);
    }
    // Persist the active policy before the synchronous switch. No request can
    // interleave these operations. On restart only the notification needs replay.
    if (base) orders.forRun(base.run_id).update(base.order_id, { activePolicy: newEngine.mold, activatedBy: orderId });
    for (const route of routes) {
      registry.deploy(route, version);
      const previous = registry.goLive(route, newVersionId);
      if (previous && previous !== newVersionId) registry.scheduleTeardown(route, previous);
    }

    await deps.reportChangeLive(world, orderId, newEngine.moldVersion);

    orders.update(orderId, {
      state: "live",
      stage: "change_applied",
      note: "Activated " + newVersionId + " replacing " + outgoing.versionId,
    });
  } catch (error) {
    orders.update(orderId, {
      state: "failed",
      stage: orders.all().some(o => o.activatedBy === orderId)
        ? "active_but_reporting_failed" : "change_order_job_error",
      note: `Applying the change order failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}
