import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const TOKEN = process.env.MOCK_WORLD_TOKEN ?? "mock-factory-token-local";
const URL_ = process.env.MOCK_WORLD_URL ?? "http://localhost:4100/mcp";

function bearerFetch(token) {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}

async function main() {
  const transport = new StreamableHTTPClientTransport(new URL(URL_), { fetch: bearerFetch(TOKEN) });
  const client = new Client({ name: "smoke", version: "0.0.1" });
  await client.connect(transport);

  const list = await client.listTools();
  console.log("tools:", list.tools.map((t) => t.name).join(", "));

  const view = await client.callTool({ name: "view", arguments: {} });
  console.log("view:", JSON.stringify(view.structuredContent));

  const ask = await client.callTool({ name: "ask_person", arguments: { persona_id: "rosa", question: "window?" } });
  console.log("ask_person:", JSON.stringify(ask.structuredContent));

  const order = await client.callTool({ name: "payments_get_order", arguments: { order_id: "CKO-1" } });
  console.log("payments_get_order:", JSON.stringify(order.structuredContent));

  const missing = await client.callTool({ name: "payments_get_order", arguments: { order_id: "NOPE" } });
  console.log("payments_get_order (missing):", JSON.stringify(missing.structuredContent));

  const ticket = await client.callTool({ name: "helpdesk_get_ticket", arguments: { ticket_id: "CK-1" } });
  console.log("helpdesk_get_ticket:", JSON.stringify(ticket.structuredContent));

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
