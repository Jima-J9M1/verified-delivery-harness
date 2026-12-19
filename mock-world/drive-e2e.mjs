// Drives the real harness end-to-end against the local mock world (server.mjs) — discovery,
// known-engine build, real ticket delivery (one straightforward, one needing approval), the
// approval's own resolution, a change order, a post-change ticket, and a consistency re-send.
import { randomUUID } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SECRET = process.env.SIMHOURS_REGISTRATION_SECRET;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:4101/mcp";
const MOCK_WORLD_URL = process.env.MOCK_WORLD_URL ?? "http://localhost:4100/mcp";
const MOCK_WORLD_TOKEN = process.env.MOCK_WORLD_TOKEN ?? "mock-factory-token-local";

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

let step = 0;
async function callTool(client, name, args) {
  step += 1;
  const result = await client.callTool({ name, arguments: args ?? {} });
  console.log(`\n=== [${step}] ${name} ===`);
  console.log(JSON.stringify(result.structuredContent ?? result, null, 2));
  return result;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForLive(client, orderId, timeoutMs = 20000) {
  const start = Date.now();
  for (;;) {
    const res = await client.callTool({ name: "order_status", arguments: { order_id: orderId } });
    const state = res.structuredContent?.state;
    if (state === "live" || state === "failed") {
      console.log(`order_status(${orderId}) -> ${state} (stage=${res.structuredContent?.stage}, note=${res.structuredContent?.note})`);
      return res.structuredContent;
    }
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${orderId} to leave state ${state}`);
    await sleep(500);
  }
}

async function main() {
  const transport = new StreamableHTTPClientTransport(new URL(BASE_URL), { fetch: signedFetch(SECRET) });
  const client = new Client({ name: "e2e-driver", version: "0.0.1" });
  await client.connect(transport);

  await callTool(client, "describe", {});

  const world = {
    mcp_url: MOCK_WORLD_URL,
    factory_token: MOCK_WORLD_TOKEN,
    app_token: "app-token-irrelevant",
    expires_at: "2026-12-20T00:00:00Z",
  };

  const orderId = "e2e-order-1";
  const submit = await callTool(client, "submit_order", {
    order_id: orderId,
    run_id: "e2e-run-1",
    kind: "new_product",
    client_name: "Halden Trail",
    request_text: "We sell outdoor gear online and get return/refund requests weekly.",
    world,
    virtual_now: "2026-12-14T00:00:00Z",
  });
  const productId = submit.structuredContent.product_id;
  console.log(`\n>>> dynamic product_id: ${productId}`);

  await waitForLive(client, orderId);

  // CK-1: rain jacket, straightforward refund, no approval needed (E1-shaped).
  const d1 = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck1-a",
    kind: "ticket.created",
    virtual_now: "2026-12-14T00:00:00Z",
    payload: { order_id: "CKO-1", ticket_id: "CK-1" },
  });
  console.log(`\n>>> CK-1 expected: handled/refund. Got status=${d1.structuredContent.status}`);

  // Consistency re-send: same ticket, a different request_id, must get the identical summary.
  const d1b = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck1-b",
    kind: "ticket.created",
    virtual_now: "2026-12-14T00:00:00Z",
    payload: { order_id: "CKO-1", ticket_id: "CK-1" },
  });
  console.log(
    `\n>>> consistency check: same summary on re-send with a new request_id = ${d1.structuredContent.summary === d1b.structuredContent.summary}`,
  );

  // CK-2: tent, $412, over the $250 threshold -> needs approval.
  const d2 = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck2-a",
    kind: "ticket.created",
    virtual_now: "2026-12-14T00:00:00Z",
    payload: { order_id: "CKO-2", ticket_id: "CK-2" },
  });
  console.log(`\n>>> CK-2 expected: deferred (needs approval). Got status=${d2.structuredContent.status}`);

  // Resolve CK-2's approval (the mock world assigns deterministic ids: appr-<channel>-<n>).
  const approvalId = "appr-refund-approvals-1";
  const dApproval = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck2-approval",
    kind: "approval.decided",
    virtual_now: "2026-12-14T00:00:00Z",
    payload: { approvalId, decision: "approved", eventId: "evt-ck2-approval-1" },
  });
  console.log(`\n>>> CK-2 approval resolution: status=${dApproval.structuredContent.status}`);

  // Change order: deploys haldenTrailV2 live for this same product.
  await callTool(client, "submit_order", {
    order_id: "e2e-change-1",
    run_id: "e2e-run-1",
    kind: "change",
    product_id: productId,
    client_name: "Halden Trail",
    request_text:
      "Starting today: extend the return window to 45 days for the holidays, give a 10% bonus " +
      "credit on late returns, and the approval threshold drops to $150.",
    world,
    virtual_now: "2026-12-16T00:00:00Z",
  });
  await sleep(1000);
  const statusAfterChange = await client.callTool({ name: "order_status", arguments: { order_id: "e2e-change-1" } });
  console.log(`\n=== order_status(e2e-change-1) ===\n${JSON.stringify(statusAfterChange.structuredContent, null, 2)}`);

  // CK-3: submitted after the change -> decided under v2's new $150 threshold ($40 headlamp,
  // well under both thresholds, so this mainly proves routing still works post-switch).
  const d3 = await callTool(client, "deliver", {
    product_id: productId,
    request_id: "req-ck3-a",
    kind: "ticket.created",
    virtual_now: "2026-12-16T00:00:00Z",
    payload: { order_id: "CKO-3", ticket_id: "CK-3" },
  });
  console.log(`\n>>> CK-3 (post-change) status=${d3.structuredContent.status}, served_by_version=${d3.structuredContent.served_by_version}`);

  console.log("\n>>> fetching mock world's own record of what it saw <<<");
  const inspect = await fetch(`${MOCK_WORLD_URL.replace(/\/mcp$/, "")}/_inspect`).then((r) => r.json());
  console.log(JSON.stringify(inspect, null, 2));

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
