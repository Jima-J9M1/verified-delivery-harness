// Ad-hoc smoke test: signs requests the way Sim Hours actually does (Standard Webhooks, per a
// real registration's own secret and example — see src/auth.ts's header comment) and calls the
// front door over MCP.
import { randomUUID } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SECRET =
  process.env.SIMHOURS_REGISTRATION_SECRET ?? `whsec_${Buffer.from("test-secret-123").toString("base64")}`;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3912/mcp";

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

async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args ?? {} });
  console.log(`\n=== ${name} ===`);
  console.log(JSON.stringify(result.structuredContent ?? result, null, 2));
  return result;
}

async function main() {
  const transport = new StreamableHTTPClientTransport(new URL(BASE_URL), {
    fetch: signedFetch(SECRET),
  });
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await client.connect(transport);

  await callTool(client, "describe", {});

  const orderArgs = {
    order_id: "order-abc-001",
    run_id: "run-001",
    kind: "new_product",
    client_name: "Halden Trail",
    request_text: "We sell outdoor gear online and get about 400 return and refund requests a week.",
    world: {
      mcp_url: "https://simhours.example/world",
      factory_token: "factory-token-xyz",
      app_token: "app-token-xyz",
      expires_at: "2026-12-20T00:00:00Z",
    },
    virtual_now: "2026-12-01T00:00:00Z",
  };

  const first = await callTool(client, "submit_order", orderArgs);
  const second = await callTool(client, "submit_order", orderArgs); // same order_id again
  const sameProduct =
    first.structuredContent.product_id === second.structuredContent.product_id;
  console.log(`\nIdempotent submit_order (same product_id both times): ${sameProduct}`);

  await callTool(client, "order_status", { order_id: orderArgs.order_id });

  // "halden-trail" is the one product this build registers statically (src/index.ts) — real
  // product routing from a submitted order isn't wired in yet (that's the stage loop/deployment
  // pieces, still unbuilt). This still exercises the real deliver tool end to end over HTTP.

  // Real ticket.created payload shape, confirmed live against the real Halden Trail world
  // (README.md's "The real ticket payload" section) — a pointer to go look an order/ticket up,
  // not the rich structured-intake shape this script used to send before that was confirmed.
  const e1Args = {
    product_id: "halden-trail",
    request_id: "req-e1",
    kind: "ticket.created",
    virtual_now: "2026-12-14T00:00:00Z",
    payload: {
      order_id: "order-e1",
      ticket_id: "ticket-e1",
    },
  };
  const d1 = await callTool(client, "deliver", e1Args);
  const d1b = await callTool(client, "deliver", e1Args); // same request_id again
  console.log(`\nIdempotent deliver (identical summary both times): ${
    d1.structuredContent.summary === d1b.structuredContent.summary
  }`);
  // This smoke test's fake adapters start with no seeded orders/tickets, so "order-e1"/
  // "ticket-e1" aren't found and the real engine correctly rejects cleanly (same code path as
  // extract.ts's "a ticket that doesn't exist in the world" test) rather than faking a pass —
  // proving the real tool call reaches the real lookup/policy engine, not that it was skipped.
  // The full E1–E10 money-moving paths, with seeded orders, are covered precisely in
  // src/ticketing/process.test.ts instead.
  console.log(`\ndeliver reached the real engine; unknown order/ticket -> status: ${d1.structuredContent.status} (expect "rejected", ticket not found)`);

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
