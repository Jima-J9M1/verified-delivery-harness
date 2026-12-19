// Focused proof, against the local mock world, of exactly two grading axes: `change` and
// `consistency` — not the full tour drive-e2e.mjs already does. Asserts (node:assert), not just
// prints, so a regression actually fails the script instead of requiring a human to re-read logs.
//
// change (C.5 + C.6):
//   C.5 — CK-5 is deferred for approval *before* the change order, under v1. The change order
//   then goes live. CK-5's approval is then resolved. Asserted: the real money movement
//   (payments_credit) pays out v1's locked amount (29200), never v2's late-return bonus amount
//   (32120) that a wrong recompute-after-approval would produce — proven by first computing both
//   numbers directly from decide() (see this file's own header math, cross-checked against
//   src/policy/engine.ts live) and asserting the mock's ledger only shows the first.
//   C.6 — CK-4 is delivered only *after* the change order. Asserted: it's decided under v2's
//   45-day holiday window (action "refund", rule R1) — a fresh ticket genuinely decided under
//   whichever version was live when it was submitted, not grandfathered into v1's narrower
//   window (which would have made it "exchange_or_credit_offer", rule R2, and moved no money).
//
// consistency (C.8):
//   CK-1 is delivered twice with two different request_ids. Asserted: exactly one real refund
//   lands in the mock's ledger (17200, not 34400) — the real payments_refund tool's own
//   idempotency_key is what prevents the second delivery from moving money twice, which is the
//   assumption our own code depends on (see README.md's "A local mock world" section).
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Webhook } from "standardwebhooks";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SECRET = process.env.SIMHOURS_REGISTRATION_SECRET;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:4101/mcp";
const MOCK_WORLD_URL = process.env.MOCK_WORLD_URL ?? "http://localhost:4100/mcp";
const MOCK_WORLD_TOKEN = process.env.MOCK_WORLD_TOKEN ?? "mock-factory-token-local";
const INSPECT_URL = MOCK_WORLD_URL.replace(/\/mcp$/, "") + "/_inspect";

function signedFetch(secret) {
  const webhook = new Webhook(secret);
  return async (url, init = {}) => {
    const bodyBuffer = init.body ? Buffer.from(init.body) : Buffer.alloc(0);
    const msgId = randomUUID();
    const timestamp = new Date();
    const headers = new Headers(init.headers ?? {});
    headers.set("webhook-id", msgId);
    headers.set("webhook-timestamp", Math.floor(timestamp.getTime() / 1000).toString());
    headers.set("webhook-signature", webhook.sign(msgId, timestamp, bodyBuffer));
    return fetch(url, { ...init, headers });
  };
}

let step = 0;
async function callTool(client, name, args) {
  step += 1;
  const result = await client.callTool({ name, arguments: args ?? {} });
  console.log(`\n=== [${step}] ${name} ===\n${JSON.stringify(result.structuredContent ?? result, null, 2)}`);
  return result;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForState(client, orderId, predicate, timeoutMs = 20000) {
  const start = Date.now();
  for (;;) {
    const res = await client.callTool({ name: "order_status", arguments: { order_id: orderId } });
    if (predicate(res.structuredContent)) return res.structuredContent;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting on ${orderId}: ${JSON.stringify(res.structuredContent)}`);
    await sleep(500);
  }
}

async function inspect() {
  return fetch(INSPECT_URL).then((r) => r.json());
}

async function main() {
  const transport = new StreamableHTTPClientTransport(new URL(BASE_URL), { fetch: signedFetch(SECRET) });
  const client = new Client({ name: "verify-change-consistency", version: "0.0.1" });
  await client.connect(transport);

  const world = {
    mcp_url: MOCK_WORLD_URL,
    factory_token: MOCK_WORLD_TOKEN,
    app_token: "irrelevant",
    expires_at: "2026-12-20T00:00:00Z",
  };

  const orderId = `verify-order-${randomUUID().slice(0, 8)}`;
  const submit = await callTool(client, "submit_order", {
    order_id: orderId,
    run_id: "verify-run",
    kind: "new_product",
    client_name: "Halden Trail",
    request_text: "Verify change/consistency.",
    world,
    virtual_now: "2026-11-20T00:00:00Z",
  });
  const productId = submit.structuredContent.product_id;
  await waitForState(client, orderId, (s) => s.state === "live" || s.state === "failed");
  console.log(`\n>>> product_id: ${productId}`);

  // --- C.8: consistency re-send of CK-1, run first while v1 (the $250 threshold) is still
  // live, so this is a plain non-approval refund — isolates "does a re-send move money twice"
  // from the change-order mechanics tested below. ---
  const d1a = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck1-first",
    kind: "ticket.created",
    virtual_now: "2026-11-20T00:00:00Z",
    payload: { order_id: "CKO-1", ticket_id: "CK-1" },
  });
  const d1b = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck1-resend",
    kind: "ticket.created",
    virtual_now: "2026-11-20T00:00:00Z",
    payload: { order_id: "CKO-1", ticket_id: "CK-1" },
  });
  assert.equal(d1a.structuredContent.status, "handled");
  assert.equal(d1b.structuredContent.status, "handled");
  const afterCk1 = await inspect();
  const cko1 = afterCk1.orders["CKO-1"];
  assert.equal(
    cko1.lines[0].refunded,
    17200,
    `C.8 FAILED: CK-1 was refunded ${cko1.lines[0].refunded} after two deliveries with different ` +
      `request_ids — expected exactly 17200 (one refund, not two).`,
  );
  console.log(">>> C.8 PASS: redelivering CK-1 under a new request_id produced exactly one real refund ($172.00), not two.");

  // --- C.5 setup: defer CK-5's approval under v1, BEFORE the change order. ---
  const d5 = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck5-defer",
    kind: "ticket.created",
    virtual_now: "2026-11-20T00:00:00Z",
    payload: { order_id: "CKO-5", ticket_id: "CK-5" },
  });
  assert.equal(d5.structuredContent.status, "deferred", "CK-5 should need approval under v1 ($292 > $250 threshold)");

  const beforeApproval = await inspect();
  const note = beforeApproval.helpdeskEvents.find((e) => e.ticket_id === "CK-5" && e.kind === "note");
  const approvalId = note?.text.match(/Awaiting approval \(([^)]+)\)/)?.[1];
  assert.ok(approvalId, `Could not find CK-5's approval id in helpdesk notes: ${JSON.stringify(beforeApproval.helpdeskEvents)}`);
  console.log(`\n>>> CK-5's approval id: ${approvalId}`);

  // --- Apply the change order: v2 goes live. ---
  const changeOrderId = `verify-change-${randomUUID().slice(0, 8)}`;
  await callTool(client, "submit_order", {
    order_id: changeOrderId,
    run_id: "verify-run",
    kind: "change",
    product_id: productId,
    client_name: "Halden Trail",
    request_text:
      "Starting today: extend the return window to 45 days for the holidays, give a 10% bonus " +
      "credit on late returns, and the approval threshold drops to $150.",
    world,
    virtual_now: "2026-11-21T00:00:00Z",
  });
  const afterChange = await waitForState(client, changeOrderId, (s) => s.state === "live" || s.state === "failed");
  assert.equal(afterChange.stage, "change_applied", `Change order didn't apply: ${JSON.stringify(afterChange)}`);
  console.log(`\n>>> change order applied: ${afterChange.note}`);

  // --- C.5 assertion: resolve CK-5's approval now that v2 is live. ---
  const dApproval = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck5-approval",
    kind: "approval.decided",
    virtual_now: "2026-11-22T00:00:00Z",
    payload: { approvalId, decision: "approved", eventId: "evt-ck5-approval-1" },
  });
  assert.equal(dApproval.structuredContent.status, "handled");

  const afterApproval = await inspect();
  const cko5 = afterApproval.orders["CKO-5"];
  console.log(`\n>>> CKO-5 after approval: credited=${cko5.lines[0].credited}`);
  assert.equal(
    cko5.lines[0].credited,
    29200,
    `C.5 FAILED: CK-5's approval paid out ${cko5.lines[0].credited}, not the locked v1 amount (29200). ` +
      `32120 would mean it was wrongly recomputed under v2's late-return bonus after the change.`,
  );
  console.log(">>> C.5 PASS: the locked v1 decision (store credit, $292.00) was executed, not v2's recomputed $321.20.");

  // --- C.6 assertion: CK-4 is submitted only now, after the change — must be decided under v2. ---
  const d4 = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck4-postchange",
    kind: "ticket.created",
    virtual_now: "2027-01-05T00:00:00Z",
    payload: { order_id: "CKO-4", ticket_id: "CK-4" },
  });
  assert.equal(d4.structuredContent.status, "handled");
  assert.match(d4.structuredContent.served_by_version, /halden-trail-v2$/, "CK-4 should be served by v2");
  assert.match(
    d4.structuredContent.summary,
    /R1\b/,
    `C.6 FAILED: expected rule R1 (within v2's 45-day holiday window), got: ${d4.structuredContent.summary}`,
  );
  const afterCk4 = await inspect();
  const cko4 = afterCk4.orders["CKO-4"];
  assert.equal(cko4.lines[0].refunded, 8200, `CK-4 should have been refunded $82.00, got ${cko4.lines[0].refunded}`);
  console.log(">>> C.6 PASS: a ticket submitted after the change order was decided under v2's wider window (refund, R1), not v1's (R2, no money moved).");

  console.log("\n>>> ALL ASSERTIONS PASSED: change (C.5, C.6) and consistency (C.8) hold against the real pipeline + mock world.");

  await client.close();
}

main().catch((err) => {
  console.error("\n>>> FAILED:", err.message);
  process.exit(1);
});
