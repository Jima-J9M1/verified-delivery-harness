import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OrderStore } from "../orders.js";
import type { WorldBrief, WorldClient } from "../discovery/types.js";
import { discoveryJobPaths, runDiscoveryJob, type WorldClientFactory } from "./discoveryJob.js";

function newOrderStore(): { orders: OrderStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "discovery-job-test-"));
  return { orders: new OrderStore(join(dir, "orders.json")), dir };
}

const brief: WorldBrief = {
  requestText: "We sell outdoor gear.",
  people: [
    { personId: "rosa", role: "head of customer ops" },
    { personId: "tomas", role: "finance lead" },
    { personId: "ivy", role: "support team lead" },
    { personId: "sam", role: "IT" },
  ],
};

function scriptedWorldClient(): WorldClient {
  return {
    async getBrief() {
      return brief;
    },
    async ask() {
      // Deliberately terse/unparseable — every field falls back to a default. The job's
      // behavior (state transitions, file writes) doesn't depend on any field actually parsing.
      return "ask Rosa";
    },
  };
}

function failingWorldClient(message: string): WorldClient {
  return {
    async getBrief(): Promise<WorldBrief> {
      throw new Error(message);
    },
    async ask() {
      throw new Error(message);
    },
  };
}

test("a successful discovery job moves the order to building with mold + conversation files written", async () => {
  const { orders, dir } = newOrderStore();
  try {
    orders.create({
      order_id: "order-1",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Automate our returns.",
      virtual_now: "2026-01-01T00:00:00Z",
    });

    let factoryCallCredentials: { mcpUrl: string; factoryToken: string } | undefined;
    const worldClientFactory: WorldClientFactory = (credentials) => {
      factoryCallCredentials = credentials;
      return scriptedWorldClient();
    };

    const paths = discoveryJobPaths(dir, "order-1");
    await runDiscoveryJob({
      orderId: "order-1",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "factory-secret" },
      orders,
      worldClientFactory,
      paths,
    });

    assert.deepEqual(factoryCallCredentials, {
      mcpUrl: "https://world.example/mcp",
      factoryToken: "factory-secret",
    });

    const record = orders.get("order-1");
    assert.equal(record?.state, "building");
    assert.equal(record?.stage, "blocked_stage_loop_not_wired");
    assert.match(record?.note ?? "", /Discovery complete: mold v1/);

    assert.ok(existsSync(paths.conversationLogPath), "conversation log should be written");
    assert.ok(existsSync(paths.moldOutputPath), "mold output should be written");

    const mold = JSON.parse(readFileSync(paths.moldOutputPath, "utf8"));
    assert.equal(mold.version, "v1");
    assert.ok(mold.policy, "written mold should have a policy block");

    const logLines = readFileSync(paths.conversationLogPath, "utf8")
      .split("\n")
      .filter((l) => l.trim().length > 0);
    assert.equal(logLines.length, 17, "one row per field spec");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the order is marked 'discovering' immediately, before the world client resolves", async () => {
  const { orders, dir } = newOrderStore();
  try {
    orders.create({
      order_id: "order-2",
      run_id: "run-2",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Automate our returns.",
      virtual_now: "2026-01-01T00:00:00Z",
    });

    let resolveBrief!: () => void;
    const briefGate = new Promise<void>((resolve) => {
      resolveBrief = resolve;
    });
    const worldClientFactory: WorldClientFactory = () => ({
      async getBrief() {
        await briefGate;
        return brief;
      },
      async ask() {
        return "ask Rosa";
      },
    });

    const paths = discoveryJobPaths(dir, "order-2");
    const jobPromise = runDiscoveryJob({
      orderId: "order-2",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "factory-secret" },
      orders,
      worldClientFactory,
      paths,
    });

    // Give the job's synchronous-to-first-await prefix a turn to run.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(orders.get("order-2")?.state, "discovering");

    resolveBrief();
    await jobPromise;
    assert.equal(orders.get("order-2")?.state, "building");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failing world client marks the order failed with the error in the note, never silently stuck", async () => {
  const { orders, dir } = newOrderStore();
  try {
    orders.create({
      order_id: "order-3",
      run_id: "run-3",
      kind: "new_product",
      client_name: "Halden Trail",
      request_text: "Automate our returns.",
      virtual_now: "2026-01-01T00:00:00Z",
    });

    const worldClientFactory: WorldClientFactory = () => failingWorldClient("connection refused");

    const paths = discoveryJobPaths(dir, "order-3");
    await runDiscoveryJob({
      orderId: "order-3",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "factory-secret" },
      orders,
      worldClientFactory,
      paths,
    });

    const record = orders.get("order-3");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "discovery_failed");
    assert.match(record?.note ?? "", /connection refused/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unknown order_id is a no-op, never a thrown/unhandled rejection", async () => {
  const { orders, dir } = newOrderStore();
  try {
    const paths = discoveryJobPaths(dir, "nonexistent-order");
    await assert.doesNotReject(
      runDiscoveryJob({
        orderId: "nonexistent-order",
        world: { mcpUrl: "https://world.example/mcp", factoryToken: "factory-secret" },
        orders,
        worldClientFactory: () => scriptedWorldClient(),
        paths,
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
