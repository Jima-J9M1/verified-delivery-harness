import { decide as depositDecision } from "../policy/deposit.js";
/**
 * Boot-time reconciliation: VersionRegistry is in-memory only, and submit_order's idempotency
 * means a lost deployment never gets a second chance to redeploy (the idempotency guard would
 * just replay the stored "accepted: true" answer without re-running the known-engine job). So
 * every process restart must rebuild the registry from what the persisted OrderStore already
 * says is live, or a restart mid-run silently orphans every "live" product — found live,
 * 2026-12-16, while fixing the order_id/product_id aliasing issue below.
 *
 * Runs once at startup, before the HTTP listener or relay loop accept any traffic.
 */

import type { OrderStore } from "../orders.js";
import type { Services } from "../services/types.js";
import type { VersionRegistry } from "../traffic/versionRegistry.js";
import { OutstandingStore } from "../ticketing/outstanding.js";
import { knownEngineJobPaths, type KnownEngine } from "./knownEngineJob.js";
import type { WorldCredentials } from "../discovery/factoryWorldCalls.js";

export function reconcileLiveOrders(opts: {
  orders: OrderStore;
  registry: VersionRegistry;
  engine: KnownEngine;
  buildServicesForOrder: (world: WorldCredentials, productId: string) => Services;
  dataDir: string;
}): void {
  const { orders, registry, engine, buildServicesForOrder, dataDir } = opts;
  for (const record of orders.all()) {
    if (record.workflow || record.kind !== "new_product" || record.state !== "live" || !record.release || !record.world) continue;
    const productId = record.product_id;
    // Never substitute the reference engine for a generated client binary.
    const deposit = record.release.version === "deposit-v1" && record.activePolicy?.version === "deposit-v1";
    if (!deposit && record.release.version !== engine.moldVersion) continue;
    const mold = record.activePolicy ?? engine.mold;
    const versionId = productId + "@" + mold.version;
    const version = {
      versionId,
      moldVersion: mold.version,
      mold,
      decide: deposit ? depositDecision : engine.decide,
      services: buildServicesForOrder(record.world, productId),
      outstanding: new OutstandingStore(knownEngineJobPaths(dataDir, productId).outstandingPath),
    };
    registry.deploy(productId, version);
    registry.goLive(productId, versionId);
    if (record.order_id !== productId) {
      registry.deploy(record.order_id, version);
      registry.goLive(record.order_id, versionId);
    }
    console.log(`Reconciled live order ${record.order_id} (product_id ${productId}) back into the version registry after restart.`);
  }
}
