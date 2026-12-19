/**
 * Tests C.5 ("mid-flight ticket decided") and C.6 ("straightforward case") from
 * solution/test-cases.md, at the wiring level — the pure policy math for both is already proven
 * in policy/engine.test.ts ("C.6 — ... after the change order"); what wasn't proven until now is
 * that runChangeOrderJob actually deploys haldenTrailV2 as a real live version, that the
 * pre-change deferred decision survives the swap untouched (same OutstandingStore instance, not
 * a second one racing the same file), and that a fresh post-change ticket is decided under the
 * newly-live version, not the one it replaced.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailV1, haldenTrailV2 } from "../policy/molds/haldenTrail.js";
import { buildFakeServices } from "../services/fakeServices.js";
import type { OrderLookup, TicketLookup } from "../services/types.js";
import { OrderStore } from "../orders.js";
import { OutstandingStore } from "../ticketing/outstanding.js";
import { processApprovalDecided, processTicketCreated } from "../ticketing/process.js";
import type { ApprovalDecidedPayload } from "../ticketing/types.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import { runChangeOrderJob } from "./changeOrderJob.js";

function baseTicket(overrides: Partial<TicketLookup>): TicketLookup {
  return {
    ticketId: "ticket-1",
    customerId: "cust-1",
    orderId: "order-1",
    text: "I'd like to return this.",
    status: "open",
    mergedInto: null,
    ...overrides,
  };
}

function baseOrder(overrides: Partial<OrderLookup>): OrderLookup {
  return {
    orderId: "order-1",
    customerId: "cust-1",
    customerEmail: "customer@example.com",
    deliveryDate: "2026-12-01",
    itemPricePaidCents: 0,
    shippingFeePaidCents: 0,
    alreadyRefundedCents: 0,
    isFinalSale: false,
    isGift: false,
    hasOpenPaymentDispute: false,
    lineId: "line-1",
    ...overrides,
  };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "change-order-job-test-"));
  const orders = new OrderStore(join(dir, "orders.json"));
  const registry = new VersionRegistry();
  const services = buildFakeServices();
  const reportChangeLiveCalls: Array<{ orderId: string; version: string }> = [];
  const deps = {
    reportChangeLive: async (_world: unknown, orderId: string, version: string) => {
      reportChangeLiveCalls.push({ orderId, version });
    },
  };
  const world = { mcpUrl: "https://example.test/mcp", factoryToken: "token" };
  // Mirrors frontDoor.ts: orders.create() always runs before runChangeOrderJob is kicked off
  // (orders.update() is a documented no-op on an unknown order_id).
  const createChangeOrder = (orderId: string, productId: string) =>
    orders.create({
      order_id: orderId,
      run_id: "run-1",
      kind: "change",
      product_id: productId,
      client_name: "Halden Trail",
      request_text: "holiday change order",
      virtual_now: "2026-12-14T00:00:00Z",
    });
  return { dir, orders, registry, services, reportChangeLiveCalls, deps, world, createChangeOrder };
}

test("runChangeOrderJob deploys haldenTrailV2 live, tears down v1, and reports it live", async () => {
  const { dir, orders, registry, services, reportChangeLiveCalls, deps, world, createChangeOrder } = setup();
  try {
    registry.deploy("halden-trail", {
      versionId: "halden-trail-v1",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      services,
      outstanding: new OutstandingStore(join(dir, "outstanding.json")),
    });
    registry.goLive("halden-trail", "halden-trail-v1");

    createChangeOrder("change-1", "halden-trail");
    await runChangeOrderJob({
      orderId: "change-1",
      productId: "halden-trail",
      world,
      newEngine: { moldVersion: haldenTrailV2.version, mold: haldenTrailV2, decide },
      orders,
      registry,
      deps,
    });

    assert.equal(registry.liveVersionId("halden-trail"), "halden-trail@halden-trail-v2");
    assert.equal(registry.hasVersion("halden-trail", "halden-trail-v1"), false, "old version torn down once nothing is in flight");
    assert.deepEqual(reportChangeLiveCalls, [{ orderId: "change-1", version: "halden-trail-v2" }]);

    const record = orders.get("change-1");
    assert.equal(record?.state, "live");
    assert.equal(record?.stage, "change_applied");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runChangeOrderJob on a product with no live version fails cleanly, not a crash", async () => {
  const { dir, orders, registry, deps, world, createChangeOrder } = setup();
  try {
    createChangeOrder("change-2", "never-deployed");
    await runChangeOrderJob({
      orderId: "change-2",
      productId: "never-deployed",
      world,
      newEngine: { moldVersion: haldenTrailV2.version, mold: haldenTrailV2, decide },
      orders,
      registry,
      deps,
    });

    const record = orders.get("change-2");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "change_order_no_live_version");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C.5 — a ticket deferred under v1 before the change order still resolves to its v1-locked amount", async () => {
  const { dir, orders, registry, services, deps, world, createChangeOrder } = setup();
  try {
    const outstanding = new OutstandingStore(join(dir, "outstanding.json"));
    registry.deploy("halden-trail", {
      versionId: "halden-trail-v1",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      services,
      outstanding,
    });
    registry.goLive("halden-trail", "halden-trail-v1");

    // E2-shaped: $420 tent, day 16 — needs approval, locked at $412 under v1's $250 threshold.
    services.helpDesk.seedTicket(baseTicket({ ticketId: "tent-1", orderId: "tent-order" }));
    services.payments.seedOrder("tent-order", baseOrder({ orderId: "tent-order", deliveryDate: "2026-11-28", itemPricePaidCents: 42000 }));
    const deferred = await processTicketCreated({ ticketId: "tent-1", orderId: "tent-order" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(deferred.status, "deferred");
    assert.equal(services.payments.calls.length, 0, "no refund before approval");

    // The holiday change order lands — v2 goes live, reusing this exact outstanding store.
    createChangeOrder("change-3", "halden-trail");
    await runChangeOrderJob({
      orderId: "change-3",
      productId: "halden-trail",
      world,
      newEngine: { moldVersion: haldenTrailV2.version, mold: haldenTrailV2, decide },
      orders,
      registry,
      deps,
    });
    assert.equal(registry.liveVersionId("halden-trail"), "halden-trail@halden-trail-v2");

    // approval.decided arrives after the switch. It must execute the amount locked at $412 —
    // not $412 minus any v2 bonus/threshold recalculation, since processApprovalDecided never
    // re-runs decide() at all; it only ever replays the stored OutstandingAction.
    const live = registry.captureLive("halden-trail")!;
    assert.equal(live.moldVersion, haldenTrailV2.version, "resolving against the now-live v2 version, not v1");
    const approval: ApprovalDecidedPayload = { approvalId: "approval-1", decision: "approved", eventId: "event-1" };
    const handled = await processApprovalDecided(approval, live.services, live.outstanding);
    live.release();

    assert.equal(handled.status, "handled");
    assert.equal(services.payments.calls.length, 1);
    assert.deepEqual(
      services.payments.calls[0]?.args,
      { orderRef: "tent-order", lineId: "line-1", amountCents: 41200, idempotencyKey: "approval:approval-1" },
      "locked at the pre-change amount, not recomputed under v2",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C.6 (wiring) — a fresh ticket submitted after the change order is decided under the newly-live haldenTrailV2", async () => {
  const { dir, orders, registry, services, deps, world, createChangeOrder } = setup();
  try {
    registry.deploy("halden-trail", {
      versionId: "halden-trail-v1",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      services,
      outstanding: new OutstandingStore(join(dir, "outstanding.json")),
    });
    registry.goLive("halden-trail", "halden-trail-v1");

    createChangeOrder("change-4", "halden-trail");
    await runChangeOrderJob({
      orderId: "change-4",
      productId: "halden-trail",
      world,
      newEngine: { moldVersion: haldenTrailV2.version, mold: haldenTrailV2, decide },
      orders,
      registry,
      deps,
    });

    const live = registry.captureLive("halden-trail")!;
    assert.equal(live.moldVersion, haldenTrailV2.version);

    // E1-shaped: $180 jacket, day 13 — under v1 this needs no approval ($172 < $250); under v2
    // it must need approval, since the threshold dropped to $150 (policy/engine.test.ts's own
    // "C.6" case, confirmed here against the actually-deployed version, not just decide() alone).
    services.helpDesk.seedTicket(baseTicket({ ticketId: "jacket-1", orderId: "jacket-order" }));
    services.payments.seedOrder("jacket-order", baseOrder({ orderId: "jacket-order", deliveryDate: "2026-12-01", itemPricePaidCents: 18000 }));
    const result = await processTicketCreated({ ticketId: "jacket-1", orderId: "jacket-order" }, "2026-12-14", live.mold, live.services, live.outstanding, live.decide);
    live.release();

    assert.equal(result.status, "deferred", "now needs approval post-change, at the $150 threshold");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
