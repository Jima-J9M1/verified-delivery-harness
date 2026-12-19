// Diagnostic for the "helpdesk_get_ticket always returns ticket_unknown" finding. Tries several
// parameter shapes directly against the real world MCP server, using this project's own
// already-connected credentials (never prints the token itself), to find which shape (if any)
// actually resolves a ticket the platform just told us about via a live deliver call.
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const orderId = process.argv[2] ?? "check-order-1";
const ticketId = process.argv[3] ?? "CK-1";

const orders = JSON.parse(readFileSync(new URL("../live-data/orders.json", import.meta.url)));
const world = orders[orderId].world;
const creds = { mcpUrl: world.mcpUrl, factoryToken: world.factoryToken };

function bearerFetch(token) {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}

const transport = new StreamableHTTPClientTransport(new URL(creds.mcpUrl), { fetch: bearerFetch(creds.factoryToken) });
const client = new Client({ name: "diagnose", version: "1.0.0" });
await client.connect(transport);

try {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  console.log("tools/list ok, tool count:", names.length);
  for (const name of ["helpdesk_get_ticket", "payments_get_order", "helpdesk_list_tickets", "payments_find_order"]) {
    const t = tools.find((x) => x.name === name);
    console.log(`--- schema for ${name} ---`, t ? JSON.stringify(t.inputSchema) : "(not found)");
  }
} catch (error) {
  console.log("tools/list THREW ->", error instanceof Error ? error.message : String(error));
}

async function tryIt(label, args) {
  try {
    const result = await client.callTool({ name: "helpdesk_get_ticket", arguments: args });
    console.log(`${label}: ->`, JSON.stringify(result.structuredContent));
  } catch (error) {
    console.log(`${label}: THREW ->`, error instanceof Error ? error.message : String(error));
  }
}

await tryIt("ticket_id only", { ticket_id: ticketId });
await tryIt("ticket_id + order_id", { ticket_id: ticketId, order_id: orderId });
await tryIt("id only", { id: ticketId });
await tryIt("ticketId (camelCase)", { ticketId: ticketId });

await client.close();
