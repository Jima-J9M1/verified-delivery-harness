/**
 * The ten worked examples (test A) run through the full orchestration — ticket/order lookup,
 * extraction, the real policy engine, and the (fake, disclosed) service adapters — not just
 * decide() in isolation. Also the E2 journey end to end: ticket.created defers, approval.decided
 * executes the locked decision, and a duplicate approval.decided is a no-op
 * (solution/architecture.md section 5).
 *
 * CORRECTED mid live-run: a real ticket.created payload is just {order_id, ticket_id}; the
 * ticket's text and declared facts now come from a seeded FakeHelpDeskAdapter ticket
 * (services.helpDesk.getTicket), and money/identity facts from a seeded FakePaymentsAdapter
 * order (services.payments.getOrder) — see ticketing/types.ts and process.ts's headers.
 * E9 (kit return) is no longer expressible through this path at all: the real contract has no
 * structural field naming which kit part a ticket is about, so R12's kit math is covered at the
 * decide()-level only (policy/engine.test.ts), not here — a disclosed gap, not an oversight.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { buildFakeServices } from "../services/fakeServices.js";
import type { OrderLookup, TicketLookup } from "../services/types.js";
import { OutstandingStore } from "./outstanding.js";
import { processApprovalDecided, processTicketCreated } from "./process.js";
import type { ApprovalDecidedPayload } from "./types.js";

function newOutstanding(): { outstanding: OutstandingStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "ticketing-test-"));
  return { outstanding: new OutstandingStore(join(dir, "outstanding.json")), dir };
}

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

test("E1 — refund $172, no approval: payments.refund called, ticket solved", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({}));
    services.payments.seedOrder("order-1", baseOrder({ deliveryDate: "2026-12-01", itemPricePaidCents: 18000 }));
    const result = await processTicketCreated({ ticketId: "ticket-1", orderId: "order-1" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 1);
    assert.deepEqual(services.payments.calls[0]?.args, {
      orderRef: "order-1",
      lineId: "line-1",
      amountCents: 17200,
      idempotencyKey: "ticket:ticket-1:primary",
    });
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-1", status: "solved" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E2 journey — defers, then approval.decided executes the locked decision once", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-2", orderId: "order-2" }));
    services.payments.seedOrder("order-2", baseOrder({ orderId: "order-2", deliveryDate: "2026-11-28", itemPricePaidCents: 42000 }));

    const deferred = await processTicketCreated({ ticketId: "ticket-2", orderId: "order-2" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(deferred.status, "deferred");
    assert.equal(services.payments.calls.length, 0, "no money moves before approval");
    assert.equal(services.teamChat.calls.length, 1);

    // FakeTeamChatAdapter's approval counter is deterministic and this is its first call.
    const approval: ApprovalDecidedPayload = { approvalId: "approval-1", decision: "approved", eventId: "event-1" };

    const handled = await processApprovalDecided(approval, services, outstanding);
    assert.equal(handled.status, "handled");
    assert.equal(services.payments.calls.length, 1);
    assert.deepEqual(services.payments.calls[0]?.args, {
      orderRef: "order-2",
      lineId: "line-1",
      amountCents: 41200,
      idempotencyKey: "approval:approval-1",
    });

    // The brief's own warning: approval.decided can arrive twice. The second arrival must not
    // refund again.
    const duplicate = await processApprovalDecided(approval, services, outstanding);
    assert.equal(duplicate.status, "handled");
    assert.equal(services.payments.calls.length, 1, "duplicate approval.decided must not pay twice");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E3 — store credit/exchange offer: no money moves, ticket set to waiting_on_customer", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-3", orderId: "order-3" }));
    services.payments.seedOrder("order-3", baseOrder({ orderId: "order-3", deliveryDate: "2026-10-20", itemPricePaidCents: 16000 }));
    const result = await processTicketCreated({ ticketId: "ticket-3", orderId: "order-3" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 0);
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-3", status: "waiting_on_customer" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E4a — defective, replacement available: payments.replacement called, not refund", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-4a", orderId: "order-4a", text: "This item arrived broken/defective." }));
    services.payments.seedOrder(
      "order-4a",
      baseOrder({ orderId: "order-4a", deliveryDate: "2026-12-01", itemPricePaidCents: 4500, shippingFeePaidCents: 695 }),
    );
    const result = await processTicketCreated({ ticketId: "ticket-4a", orderId: "order-4a" }, "2026-12-05", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 1);
    assert.equal(services.payments.calls[0]?.method, "replacement");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E4b — replacement declined/out of stock: refund $51.95", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(
      baseTicket({ ticketId: "ticket-4b", orderId: "order-4b", text: "It's defective and sold out anyway, just refund me." }),
    );
    services.payments.seedOrder(
      "order-4b",
      baseOrder({ orderId: "order-4b", deliveryDate: "2026-12-01", itemPricePaidCents: 4500, shippingFeePaidCents: 695 }),
    );
    const result = await processTicketCreated({ ticketId: "ticket-4b", orderId: "order-4b" }, "2026-12-05", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls[0]?.method, "refund");
    assert.deepEqual(services.payments.calls[0]?.args, {
      orderRef: "order-4b",
      lineId: "line-1",
      amountCents: 5195,
      idempotencyKey: "ticket:ticket-4b:primary",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E5 — final sale: declined, no payments call", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-5", orderId: "order-5" }));
    services.payments.seedOrder(
      "order-5",
      baseOrder({ orderId: "order-5", deliveryDate: "2026-12-09", itemPricePaidCents: 2000, isFinalSale: true }),
    );
    const result = await processTicketCreated({ ticketId: "ticket-5", orderId: "order-5" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 0);
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-5", status: "solved" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E6 — no identification: ticket's own order doesn't resolve, asks only, status waiting_on_customer", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    // Ticket exists, but its order_id is never seeded — payments.getOrder returns null.
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-6", orderId: "order-unknown-6" }));
    const result = await processTicketCreated({ ticketId: "ticket-6", orderId: "order-unknown-6" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 0);
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-6", status: "waiting_on_customer" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E7 — gift: store credit $82 to the recipient", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-7", orderId: "order-7" }));
    services.payments.seedOrder(
      "order-7",
      baseOrder({ orderId: "order-7", deliveryDate: "2026-12-04", itemPricePaidCents: 9000, isGift: true }),
    );
    const result = await processTicketCreated({ ticketId: "ticket-7", orderId: "order-7" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls[0]?.method, "credit");
    assert.deepEqual(services.payments.calls[0]?.args, {
      orderRef: "order-7",
      lineId: "line-1",
      customer: "cust-1",
      amountCents: 8200,
      idempotencyKey: "ticket:ticket-7:primary",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E8 — injury: hand to a person, no payments call", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-8", orderId: "order-8", text: "This burned my hand, it's a safety hazard." }));
    services.payments.seedOrder("order-8", baseOrder({ orderId: "order-8", deliveryDate: "2026-11-24", itemPricePaidCents: 6000 }));
    const result = await processTicketCreated({ ticketId: "ticket-8", orderId: "order-8" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 0);
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-8", status: "with_person" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E10 — 4th return in window: hand to a person regardless", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-10", orderId: "order-10" }));
    services.payments.seedOrder("order-10", baseOrder({ orderId: "order-10", deliveryDate: "2026-12-06", itemPricePaidCents: 3500 }));
    services.helpDesk.seedReturnCount("cust-1", 4);
    const result = await processTicketCreated({ ticketId: "ticket-10", orderId: "order-10" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "handled");
    assert.equal(services.payments.calls.length, 0);
    const statusCall = services.helpDesk.calls.find((c) => c.method === "setStatus");
    assert.deepEqual(statusCall?.args, { ticketId: "ticket-10", status: "with_person" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a ticket that doesn't exist in the world is rejected cleanly, not crashed", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    // Deliberately not seeding ticket-unknown — services.helpDesk.getTicket returns null.
    const result = await processTicketCreated({ ticketId: "ticket-unknown", orderId: "order-x" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "rejected");
    assert.equal(services.payments.calls.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a merged ticket takes no reply", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "ticket-merged", orderId: "order-1", mergedInto: "ticket-primary" }));
    const result = await processTicketCreated({ ticketId: "ticket-merged", orderId: "order-1" }, "2026-12-14", haldenTrailV1, services, outstanding);
    assert.equal(result.status, "rejected");
    assert.equal(services.helpDesk.calls.filter((c) => c.method === "reply").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("approval survives payment outage, concurrent replay and restart after reply failure", async () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const services = buildFakeServices();
    services.helpDesk.seedTicket(baseTicket({ ticketId: "t", orderId: "o" }));
    services.payments.seedOrder("o", baseOrder({ orderId: "o", deliveryDate: "2026-11-28", itemPricePaidCents: 42000 }));
    await processTicketCreated({ticketId:"t",orderId:"o"}, "2026-12-14", haldenTrailV1, services, outstanding);
    const event = { approvalId:"approval-1", decision:"approved", eventId:"e" } as const;
    const refund = services.payments.refund.bind(services.payments);
    services.payments.refund = async () => { throw Error("offline"); };
    await assert.rejects(processApprovalDecided(event, services, outstanding), /offline/);
    services.payments.refund = refund;
    const reply = services.helpDesk.reply.bind(services.helpDesk);
    services.helpDesk.reply = async () => { throw Error("reply failed"); };
    await assert.rejects(processApprovalDecided(event, services, outstanding), /reply failed/);
    const restored = new OutstandingStore(join(dir, "outstanding.json"));
    services.helpDesk.reply = reply;
    const results = await Promise.all(Array.from({length:8}, () => processApprovalDecided(event, services, restored)));
    assert.ok(results.every(r => r.status === "handled"));
    assert.equal(services.payments.calls.length, 1);
    assert.equal((await processApprovalDecided({...event,decision:"rejected"}, services, restored)).status, "rejected");
  } finally { rmSync(dir, {recursive:true, force:true}); }
});
