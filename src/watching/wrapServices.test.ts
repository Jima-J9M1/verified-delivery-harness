import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFakeServices } from "../services/fakeServices.js";
import { AdapterCallLog } from "./adapterCallLog.js";
import { wrapServices } from "./wrapServices.js";

function newLog(): { log: AdapterCallLog; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "adapter-log-test-"));
  return { log: new AdapterCallLog(join(dir, "calls.jsonl")), dir };
}

test("a successful call is logged with outcomeOk true and passes through its real result", async () => {
  const { log, dir } = newLog();
  try {
    const services = buildFakeServices();
    services.payments.seedOrder("order-1", {
      orderId: "order-1",
      customerId: "cust-1",
      customerEmail: "a@b.com",
      deliveryDate: "2026-12-01",
      itemPricePaidCents: 1000,
      shippingFeePaidCents: 0,
      alreadyRefundedCents: 0,
      isFinalSale: false,
      isGift: false,
      hasOpenPaymentDispute: false,
      lineId: "line-1",
    });
    const wrapped = wrapServices(services, log, "halden-trail");

    const order = await wrapped.payments.getOrder("order-1");
    assert.equal(order?.orderId, "order-1");

    const rows = log.readAll();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.service, "payments");
    assert.equal(rows[0]?.method, "getOrder");
    assert.equal(rows[0]?.outcomeOk, true);
    assert.equal(rows[0]?.productId, "halden-trail");
    assert.equal(rows[0]?.retryCount, 0);
    assert.ok(rows[0]!.durationMs >= 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failing call is logged with outcomeOk false and the error message, and still throws", async () => {
  const { log, dir } = newLog();
  try {
    const services = buildFakeServices();
    const brokenPayments = {
      ...services.payments,
      refund: async () => {
        throw new Error("503 Service Unavailable");
      },
    };
    const wrapped = wrapServices({ ...services, payments: brokenPayments }, log, "halden-trail");

    await assert.rejects(
      wrapped.payments.refund({ orderRef: "order-1", lineId: "line-1", amountCents: 100, idempotencyKey: "k" }),
      /503/,
    );

    const rows = log.readAll();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.outcomeOk, false);
    assert.equal(rows[0]?.errorMessage, "503 Service Unavailable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wrapping covers every service family", async () => {
  const { log, dir } = newLog();
  try {
    const services = buildFakeServices();
    const wrapped = wrapServices(services, log, "halden-trail");
    await wrapped.teamChat.requestApproval({ summary: "s", amountCents: 100, idempotencyKey: "k" });
    await wrapped.helpDesk.reply({ ticketId: "t", message: "m" });
    const rows = log.readAll();
    assert.deepEqual(
      rows.map((r) => r.service),
      ["teamChat", "helpDesk"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
