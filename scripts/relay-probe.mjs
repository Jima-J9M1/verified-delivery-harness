// One-shot probe: lists the real relay MCP server's tools (self-describing JSON Schema) so the
// real wire shape of endpoint_inbox_next/endpoint_reply/endpoint_inbox_ack/run_webhook_send is
// known from the server itself, not guessed. Needs RELAY_KEY (the swrelay.v1.... bearer token
// from endpoint_register with transport: relay).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const RELAY_URL = process.env.RELAY_URL ?? "https://simhours.10academy.org/api/mcp/relay";
const RELAY_KEY = process.env.RELAY_KEY;
if (!RELAY_KEY) {
  console.error("Set RELAY_KEY to the swrelay.v1.... bearer token.");
  process.exit(1);
}

const transport = new StreamableHTTPClientTransport(new URL(RELAY_URL), {
  requestInit: { headers: { Authorization: `Bearer ${RELAY_KEY}` } },
});
const client = new Client({ name: "relay-probe", version: "0.0.1" });
await client.connect(transport);

const tools = await client.listTools();
console.log("=== tools/list ===");
console.log(JSON.stringify(tools, null, 2));

console.log("\n=== endpoint_inbox_next (empty inbox expected) ===");
try {
  const next = await client.callTool({ name: "endpoint_inbox_next", arguments: {} });
  console.log(JSON.stringify(next, null, 2));
} catch (error) {
  console.error("endpoint_inbox_next threw:", error);
}

await client.close();
