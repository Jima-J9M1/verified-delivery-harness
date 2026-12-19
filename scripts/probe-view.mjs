import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const orders = JSON.parse(readFileSync("live-data/orders.json", "utf8"));
const order = orders["check-order-1"];
const creds = order.world;

const client = new Client({ name: "probe", version: "0.0.1" });
const transport = new StreamableHTTPClientTransport(new URL(creds.mcpUrl), {
  requestInit: { headers: { Authorization: `Bearer ${creds.factoryToken}` } },
});
await client.connect(transport);

const result = await client.callTool({ name: "view", arguments: {} });
console.log(JSON.stringify(result, null, 2));

await client.close();
