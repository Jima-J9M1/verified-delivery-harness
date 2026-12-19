import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const orderId = process.argv[2];
const orders = JSON.parse(readFileSync("/Users/jima/Documents/workflow10/tasks/2026-12-14-trp2-week-2-the-verified-delivery-harness/harness/live-data/orders.json"));
const world = orders[orderId].world;

function bearerFetch(token) {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}

const transport = new StreamableHTTPClientTransport(new URL(world.mcpUrl), { fetch: bearerFetch(world.factoryToken) });
const client = new Client({ name: "list-tools", version: "1.0.0" });
await client.connect(transport);
const { tools } = await client.listTools();
for (const t of tools) {
  console.log(t.name, JSON.stringify(t.inputSchema));
}
await client.close();
