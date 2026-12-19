import { randomUUID } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SECRET = process.env.SIMHOURS_REGISTRATION_SECRET;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:4101/mcp";
const MOCK_WORLD_URL = process.env.MOCK_WORLD_URL ?? "http://localhost:4100/mcp";
const MOCK_WORLD_TOKEN = process.env.MOCK_WORLD_TOKEN ?? "mock-factory-token-local";
const ORDER_ID = process.argv[2] ?? "restart-test-order-1";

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

const transport = new StreamableHTTPClientTransport(new URL(BASE_URL), { fetch: signedFetch(SECRET) });
const client = new Client({ name: "submit-one", version: "0.0.1" });
await client.connect(transport);

const result = await client.callTool({
  name: "submit_order",
  arguments: {
    order_id: ORDER_ID,
    run_id: "restart-test-run",
    kind: "new_product",
    client_name: "Halden Trail",
    request_text: "Restart-recovery test order.",
    world: {
      mcp_url: MOCK_WORLD_URL,
      factory_token: MOCK_WORLD_TOKEN,
      app_token: "irrelevant",
      expires_at: "2026-12-20T00:00:00Z",
    },
    virtual_now: "2026-12-14T00:00:00Z",
  },
});
console.log(JSON.stringify(result.structuredContent));
await client.close();
