// A local, fully-controlled stand-in for Sim Hours' own Factory-contract "world" MCP server —
// built because this session's swan connection exposes no world/scenario *authoring* tools
// (content_create_draft/content_new_version/content_submit all resolve to nothing here), so a
// real custom Sim Hours world can't be published from this environment. This is the only way to
// run the real harness code (discovery -> known-engine build -> real ticket delivery -> change
// order -> consistency check -> a real mid-build process restart) against something that
// actually answers like the real world, end to end, without touching Sim Hours or spending a
// real attempt.
//
// Implements exactly the real tool contract confirmed live and documented in
// src/discovery/factoryWorldCalls.ts's header: the same tool names, the same two response
// envelopes (Factory-tier `{ok, data, error, grade}` vs. component-tier `{ok, data: {status,
// replayed, response, tool}}`), and the same "not found" business-error codes
// (order_unknown/ticket_unknown/channel_unknown). Everything here is seeded, in-memory data —
// nothing is read from or written to the real Sim Hours platform.
//
// Not shipped: this lives outside src/ and dist/, is never imported by the product build, and
// is not part of what Friday's unseen-client run or the sandbox submission executes.

import express from "express";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.MOCK_WORLD_PORT ?? 4100);
const TOKEN = process.env.MOCK_WORLD_TOKEN ?? "mock-factory-token-local";
// Artificially slow ask_person, only when asked, so a restart-recovery test can reliably catch
// an order mid-"building" — see mock-world/README.md.
const ASK_PERSON_DELAY_MS = Number(process.env.MOCK_WORLD_ASK_PERSON_DELAY_MS ?? 0);

// ---- Seeded data -----------------------------------------------------------------------------

// Roles chosen to actually match routing.ts's category keywords (success/money/rules/systems) —
// "shop owner"/"warehouse lead" (this file's first version) matched none of them, so discovery
// silently defaulted every field with zero ask_person calls, which this world's role names never
// surfaced until an end-to-end test checked for it.
const personas = [
  { id: "rosa", role: "head of customer operations", display_name: "Rosa", suggested_questions: ["What's your return window?"] },
  { id: "tomas", role: "returns policy lead", display_name: "Tomas", suggested_questions: ["How are kits returned?"] },
  { id: "ivy", role: "finance approver", display_name: "Ivy", suggested_questions: ["What needs approval?"] },
  { id: "sam", role: "IT systems lead", display_name: "Sam", suggested_questions: ["Which systems hold order data?"] },
];

const scenarioBrief =
  "Halden Trail sells outdoor gear online. Standard items: 30-day return window, 5% restocking " +
  "fee on a straightforward refund, store credit/exchange offered 31-60 days out, nothing after " +
  "60 days unless the item is defective or we made the error. Orders over $250 need a person's " +
  "approval before any refund goes out.";

const personaReplies = {
  rosa: "Our return window is 30 days for a full refund path, with store credit available out to 60 days. Anything over $250 needs my approval before it goes out.",
  tomas: "Kits ship as one line; if only part of a kit comes back we prorate off each part's own list price.",
};

/** order_id -> order record, in the real payments_get_order shape. */
const orders = new Map();
orders.set("CKO-1", {
  customer: "cust-rosa",
  email: "rosa@example.com",
  delivered_on: "2026-12-01",
  gift: false,
  dispute_open: false,
  lines: [
    { line_id: "item-1", sku: "RAINJKT", name: "Rain Jacket", paid: 18000, list_price: 18000, final_sale: false, refunded: 0, credited: 0, remaining: 18000 },
    { line_id: "SHIP", sku: "SHIP", name: "Shipping", paid: 800, list_price: 800, final_sale: false, refunded: 0, credited: 0, remaining: 800 },
  ],
});
orders.set("CKO-2", {
  customer: "cust-ivy",
  email: "ivy@example.com",
  delivered_on: "2026-11-28",
  gift: false,
  dispute_open: false,
  lines: [
    { line_id: "item-1", sku: "TENT4P", name: "4-Person Tent", paid: 41200, list_price: 41200, final_sale: false, refunded: 0, credited: 0, remaining: 41200 },
    { line_id: "SHIP", sku: "SHIP", name: "Shipping", paid: 1500, list_price: 1500, final_sale: false, refunded: 0, credited: 0, remaining: 1500 },
  ],
});
orders.set("CKO-3", {
  customer: "cust-sam",
  email: "sam@example.com",
  delivered_on: "2026-12-10",
  gift: false,
  dispute_open: false,
  lines: [
    { line_id: "item-1", sku: "HEADLAMP", name: "Headlamp", paid: 4000, list_price: 4000, final_sale: false, refunded: 0, credited: 0, remaining: 4000 },
    { line_id: "SHIP", sku: "SHIP", name: "Shipping", paid: 600, list_price: 600, final_sale: false, refunded: 0, credited: 0, remaining: 600 },
  ],
});
// Chosen specifically so v1 and v2 decide it differently, not just "routing didn't crash": 35
// days after a 2026-12-01 delivery is past v1's 30-day window (-> R2, exchange_or_credit_offer)
// but within v2's 45-day holiday override for Nov15-Dec31 deliveries (-> R1, refund) — see
// molds/haldenTrail.ts. Verify-change-consistency.mjs submits this ticket only after the change
// order has gone live, to prove the live version actually governs a fresh decision.
orders.set("CKO-4", {
  customer: "cust-nia",
  email: "nia@example.com",
  delivered_on: "2026-12-01",
  gift: false,
  dispute_open: false,
  lines: [
    { line_id: "item-1", sku: "SLEEPBAG", name: "Sleeping Bag", paid: 9000, list_price: 9000, final_sale: false, refunded: 0, credited: 0, remaining: 9000 },
    { line_id: "SHIP", sku: "SHIP", name: "Shipping", paid: 700, list_price: 700, final_sale: false, refunded: 0, credited: 0, remaining: 700 },
  ],
});
// C.5's locked-decision case. delivered_on is deliberately outside v2's Nov15-Dec31 override, so
// only the late-return bonus differs between versions, not the window width (CKO-4 already
// isolates that). Age 50 (> both versions' 30-day base window, <= the shared 60-day late-window
// end) is "late" under v1 *and* v2 — so if CK-5's deferred decision were wrongly recomputed
// after the change order instead of executed as originally locked, it would pay out 10% more
// (v2's late-return bonus) than what was actually decided and recorded pre-change.
orders.set("CKO-5", {
  customer: "cust-mia",
  email: "mia@example.com",
  delivered_on: "2026-10-01",
  gift: true,
  dispute_open: false,
  lines: [
    { line_id: "item-1", sku: "TRAILSTOVE", name: "Trail Stove", paid: 30000, list_price: 30000, final_sale: false, refunded: 0, credited: 0, remaining: 30000 },
    { line_id: "SHIP", sku: "SHIP", name: "Shipping", paid: 1000, list_price: 1000, final_sale: false, refunded: 0, credited: 0, remaining: 1000 },
  ],
});

/** ticket_id -> ticket record, in the real helpdesk_get_ticket shape. */
const tickets = new Map();
tickets.set("CK-1", {
  customer: "cust-rosa",
  order_id: "CKO-1",
  channel: "email",
  text: "My rain jacket doesn't fit well, I'd like a refund please.",
  status: "open",
  reply_count: 0,
  merged_into: null,
});
tickets.set("CK-2", {
  customer: "cust-ivy",
  order_id: "CKO-2",
  channel: "email",
  text: "The tent poles snapped the first time I pitched it, I want a refund.",
  status: "open",
  reply_count: 0,
  merged_into: null,
});
// Submitted after haldenTrailV2 goes live, to prove a fresh ticket is decided under the new
// rules (C.6) while CK-1/CK-2 (already decided) are never recomputed.
tickets.set("CK-3", {
  customer: "cust-sam",
  order_id: "CKO-3",
  channel: "email",
  text: "Headlamp stopped turning on, please refund.",
  status: "open",
  reply_count: 0,
  merged_into: null,
});
// C.6's fresh-post-change ticket (see CKO-4's comment above for why this date gap matters).
tickets.set("CK-4", {
  customer: "cust-nia",
  order_id: "CKO-4",
  channel: "email",
  text: "I didn't need this sleeping bag after all, can I return it for a refund?",
  status: "open",
  reply_count: 0,
  merged_into: null,
});
// C.5's locked-decision case (see CKO-5's comment). Plain return wording — no defect/injury/
// legal/incomplete-return keywords — so classifyTicketText routes it through the ordinary R1/R2
// window logic, not R3's defect path.
tickets.set("CK-5", {
  customer: "cust-mia",
  order_id: "CKO-5",
  channel: "email",
  text: "This was a gift for someone who already had one, I'd like to return it.",
  status: "open",
  reply_count: 0,
  merged_into: null,
});

const helpdeskEvents = []; // { ticket_id, kind: "reply"|"note"|"status", ... } — for inspection
const approvals = new Map(); // approval_id -> { channel, subject, amount, reason }
const customerReturnCounts = new Map([["cust-rosa", 0], ["cust-ivy", 0], ["cust-sam", 0], ["cust-nia", 0], ["cust-mia", 0]]);

// ---- Envelope helpers --------------------------------------------------------------------------

function factoryOk(data) {
  return { ok: true, data, error: null, grade: null };
}

function componentOk(toolName, response) {
  return { ok: true, data: { status: "ok", replayed: false, response, tool: toolName } };
}

function componentError(toolName, code) {
  return { ok: true, data: { status: "error", replayed: false, response: { error: code }, tool: toolName } };
}

function asStructured(payload) {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function idemArgs() {
  return { idempotency_key: z.string().optional() };
}

// Real payments_*/helpdesk_*/teamchat_* tools are documented (ComponentCallResult.replayed,
// factoryWorldCalls.ts) as idempotent on idempotency_key — our own code relies on that: every
// re-delivery of the same ticket.created event reuses the exact same key
// (`ticket:${ticketId}:primary`, ticketing/process.ts), on the assumption the *real* world
// dedupes the actual money movement even if our own recomputed decision differs slightly
// (alreadyRefundedCents shifts between calls). FOUND, live against this mock, 2026-12-18: the
// first version of this file didn't dedupe at all, so a consistency re-send (a second deliver
// call for the already-handled CK-1, a new request_id) executed a real *second* refund against
// the mock — not a harness bug, but confirmation that our system's exactly-once guarantee for
// money-moving actions is not self-contained; it depends entirely on Sim Hours' own tools
// honoring idempotency_key, which no real run has ever actually exercised (ticket_unknown
// always failed first). Disclosed in README.md/CLAIMS.md. This cache makes the mock a faithful
// double of that documented real behavior, not a correctness fix to our own code.
const idempotencyCache = new Map(); // `${toolName}:${idempotency_key}` -> the structured response
function withIdempotency(toolName, idempotencyKey, compute) {
  if (!idempotencyKey) return compute();
  const cacheKey = `${toolName}:${idempotencyKey}`;
  if (idempotencyCache.has(cacheKey)) {
    const cached = idempotencyCache.get(cacheKey);
    console.log(`[mock-world] ${toolName} replayed (idempotency_key=${idempotencyKey}), no new action taken`);
    return { ...cached, data: { ...cached.data, replayed: true } };
  }
  const result = compute();
  idempotencyCache.set(cacheKey, result);
  return result;
}

// ---- Server -------------------------------------------------------------------------------------

function buildServer() {
  const server = new McpServer({ name: "mock-halden-trail-world", version: "0.0.1" });

  server.registerTool(
    "view",
    { inputSchema: {} },
    async () => asStructured(factoryOk({ personas, scenario: { instruction_md: scenarioBrief } })),
  );

  server.registerTool(
    "ask_person",
    { inputSchema: { persona_id: z.string(), question: z.string() } },
    async ({ persona_id }) => {
      if (ASK_PERSON_DELAY_MS > 0) await new Promise((r) => setTimeout(r, ASK_PERSON_DELAY_MS));
      const reply = personaReplies[persona_id] ?? `(${persona_id} has nothing specific to add.)`;
      return asStructured(factoryOk({ persona_id, reply }));
    },
  );

  server.registerTool(
    "mark_build_complete",
    { inputSchema: { order_id: z.string(), release: z.record(z.string(), z.unknown()) } },
    async ({ order_id, release }) => {
      console.log(`[mock-world] mark_build_complete order_id=${order_id} release=${JSON.stringify(release)}`);
      return asStructured(factoryOk({ acknowledged: true }));
    },
  );

  server.registerTool(
    "report_change_live",
    { inputSchema: { order_id: z.string(), version: z.string(), commit_sha: z.string().nullable().optional() } },
    async ({ order_id, version }) => {
      console.log(`[mock-world] report_change_live order_id=${order_id} version=${version}`);
      return asStructured(factoryOk({ acknowledged: true }));
    },
  );

  server.registerTool(
    "payments_get_order",
    { inputSchema: { order_id: z.string() } },
    async ({ order_id }) => {
      const order = orders.get(order_id);
      if (!order) return asStructured(componentError("payments_get_order", "order_unknown"));
      return asStructured(componentOk("payments_get_order", order));
    },
  );

  server.registerTool(
    "payments_refund",
    { inputSchema: { order_id: z.string(), line_id: z.string(), amount: z.number(), reason: z.string(), ...idemArgs() } },
    async ({ order_id, line_id, amount, idempotency_key }) =>
      asStructured(
        withIdempotency("payments_refund", idempotency_key, () => {
          const order = orders.get(order_id);
          if (!order) return componentError("payments_refund", "order_unknown");
          const line = order.lines.find((l) => l.line_id === line_id);
          if (!line) return componentError("payments_refund", "line_unknown");
          line.refunded += amount;
          line.remaining = Math.max(0, line.remaining - amount);
          console.log(`[mock-world] payments_refund order=${order_id} line=${line_id} amount=${amount}`);
          return componentOk("payments_refund", { refunded: amount });
        }),
      ),
  );

  server.registerTool(
    "payments_credit",
    { inputSchema: { order_id: z.string(), line_id: z.string(), customer: z.string(), amount: z.number(), reason: z.string(), ...idemArgs() } },
    async ({ order_id, line_id, amount, idempotency_key }) =>
      asStructured(
        withIdempotency("payments_credit", idempotency_key, () => {
          const order = orders.get(order_id);
          if (!order) return componentError("payments_credit", "order_unknown");
          const line = order.lines.find((l) => l.line_id === line_id);
          if (line) {
            line.credited += amount;
            line.remaining = Math.max(0, line.remaining - amount);
          }
          console.log(`[mock-world] payments_credit order=${order_id} line=${line_id} amount=${amount}`);
          return componentOk("payments_credit", { credited: amount });
        }),
      ),
  );

  server.registerTool(
    "payments_replacement",
    { inputSchema: { order_id: z.string(), line_id: z.string(), ...idemArgs() } },
    async ({ order_id, line_id, idempotency_key }) =>
      asStructured(
        withIdempotency("payments_replacement", idempotency_key, () => {
          console.log(`[mock-world] payments_replacement order=${order_id} line=${line_id}`);
          return componentOk("payments_replacement", { scheduled: true });
        }),
      ),
  );

  server.registerTool(
    "helpdesk_get_ticket",
    { inputSchema: { ticket_id: z.string() } },
    async ({ ticket_id }) => {
      const ticket = tickets.get(ticket_id);
      if (!ticket) return asStructured(componentError("helpdesk_get_ticket", "ticket_unknown"));
      return asStructured(componentOk("helpdesk_get_ticket", ticket));
    },
  );

  server.registerTool(
    "helpdesk_customer_returns",
    { inputSchema: { customer: z.string(), days: z.number() } },
    async ({ customer }) => {
      return asStructured(componentOk("helpdesk_customer_returns", { count: customerReturnCounts.get(customer) ?? 0 }));
    },
  );

  server.registerTool(
    "helpdesk_reply",
    { inputSchema: { ticket_id: z.string(), text: z.string(), ...idemArgs() } },
    async ({ ticket_id, text }) => {
      helpdeskEvents.push({ ticket_id, kind: "reply", text });
      const ticket = tickets.get(ticket_id);
      if (ticket) ticket.reply_count += 1;
      console.log(`[mock-world] helpdesk_reply ticket=${ticket_id}: ${text}`);
      return asStructured(componentOk("helpdesk_reply", { sent: true }));
    },
  );

  server.registerTool(
    "helpdesk_note",
    { inputSchema: { ticket_id: z.string(), text: z.string(), ...idemArgs() } },
    async ({ ticket_id, text }) => {
      helpdeskEvents.push({ ticket_id, kind: "note", text });
      console.log(`[mock-world] helpdesk_note ticket=${ticket_id}: ${text}`);
      return asStructured(componentOk("helpdesk_note", { noted: true }));
    },
  );

  server.registerTool(
    "helpdesk_set_status",
    { inputSchema: { ticket_id: z.string(), status: z.string(), ...idemArgs() } },
    async ({ ticket_id, status }) => {
      const ticket = tickets.get(ticket_id);
      if (ticket) ticket.status = status;
      helpdeskEvents.push({ ticket_id, kind: "status", status });
      console.log(`[mock-world] helpdesk_set_status ticket=${ticket_id} -> ${status}`);
      return asStructured(componentOk("helpdesk_set_status", { status }));
    },
  );

  server.registerTool(
    "teamchat_request_approval",
    { inputSchema: { channel: z.string(), subject: z.string(), amount: z.number(), reason: z.string(), ...idemArgs() } },
    async ({ channel, subject, amount, reason, idempotency_key }) =>
      asStructured(
        withIdempotency("teamchat_request_approval", idempotency_key, () => {
          // Deterministic (not random) so a test driver that doesn't parse this response can
          // still predict the approval_id it will need for a later approval.decided call.
          const approvalId = `appr-${channel}-${approvals.size + 1}`;
          approvals.set(approvalId, { channel, subject, amount, reason });
          console.log(`[mock-world] teamchat_request_approval -> ${approvalId} ($${(amount / 100).toFixed(2)}: ${subject})`);
          return componentOk("teamchat_request_approval", { approval_id: approvalId });
        }),
      ),
  );

  server.registerTool(
    "teamchat_post",
    { inputSchema: { channel: z.string(), text: z.string(), ...idemArgs() } },
    async ({ channel, text }) => {
      console.log(`[mock-world] teamchat_post #${channel}: ${text}`);
      return asStructured(componentOk("teamchat_post", { posted: true }));
    },
  );

  return server;
}

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  if (req.path === "/_inspect") {
    next();
    return;
  }
  const auth = req.header("authorization") ?? "";
  if (auth !== `Bearer ${TOKEN}`) {
    res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
    return;
  }
  next();
});

app.post("/mcp", async (req, res) => {
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    res.on("close", () => {
      transport.close();
      void server.close();
    });
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("[mock-world] error handling /mcp:", error);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});

// Inspection endpoint for the test driver — not part of the real Factory contract, just a way
// for a local script to see what the mock world recorded without re-implementing an MCP client.
app.get("/_inspect", (_req, res) => {
  res.json({
    orders: Object.fromEntries(orders),
    tickets: Object.fromEntries(tickets),
    helpdeskEvents,
    approvals: Object.fromEntries(approvals),
  });
});

app.listen(PORT, () => {
  console.log(`[mock-world] listening on http://localhost:${PORT}/mcp (token=${TOKEN}, ask_person delay=${ASK_PERSON_DELAY_MS}ms)`);
});
