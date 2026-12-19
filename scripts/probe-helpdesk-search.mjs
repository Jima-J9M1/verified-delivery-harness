import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const orderId = process.argv[2];
const orders = JSON.parse(readFileSync("live-data/orders.json"));
const world = orders[orderId].world;

function bearerFetch(token) {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}

const transport = new StreamableHTTPClientTransport(new URL(world.mcpUrl), { fetch: bearerFetch(world.factoryToken) });
const client = new Client({ name: "probe", version: "1.0.0" });
await client.connect(transport);

async function tryIt(label, name, args) {
  try {
    const r = await client.callTool({ name, arguments: args });
    console.log(`${label}: ->`, JSON.stringify(r.structuredContent));
  } catch (e) {
    console.log(`${label}: THREW ->`, e instanceof Error ? e.message : String(e));
  }
}

await tryIt("helpdesk_search CK-1", "helpdesk_search", { query: "CK-1" });
await tryIt("helpdesk_search CKO-1", "helpdesk_search", { query: "CKO-1" });
await tryIt("payments_get CKO-1", "payments_get", { order_id: "CKO-1" });
await tryIt("helpdesk_get_ticket CK-1 again", "helpdesk_get_ticket", { ticket_id: "CK-1" });

await client.close();
