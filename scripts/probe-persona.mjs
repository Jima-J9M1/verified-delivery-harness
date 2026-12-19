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

async function tryAsk(personaId, question) {
  try {
    const result = await client.callTool({ name: "ask_person", arguments: { persona_id: personaId, question } });
    console.log(personaId, "->", JSON.stringify(result));
  } catch (err) {
    console.log(personaId, "-> ERROR", JSON.stringify(err, Object.getOwnPropertyNames(err)));
  }
}

await tryAsk("rosa", "What matters most to you?");
await tryAsk("owner", "What matters most to you?");
await tryAsk("client", "What matters most to you?");
await tryAsk("", "What matters most to you?");

await client.close();
