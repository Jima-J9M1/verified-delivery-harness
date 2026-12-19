import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OrderStore } from "../orders.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import { knownEngineJobPaths, runKnownEngineJob } from "./knownEngineJob.js";
import { buildFakeServices } from "../services/fakeServices.js";
import type { Decide, Mold } from "../policy/types.js";

const noopDiscoveryDeps = {
  runDiscovery: async () => ({
    version: "v1",
    createdAt: "2026-01-01T00:00:00Z",
    money: {} as never,
    policy: {} as never,
    windowOverrides: [],
    success: {} as never,
    systems: {} as never,
  }),
  createWorldClient: () => ({
    getBrief: async () => ({ requestText: "", people: [] }),
    ask: async () => "",
  }),
};

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "known-engine-job-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const stubMold: Mold = { version: "test-v1" } as Mold;
const stubDecide: Decide = () => ({
  action: "decline",
  needsApproval: false,
  explanation: "stub",
  ruleRefs: ["R0"],
});

test("known-engine job: deploys, goes live, and calls markBuildComplete exactly once", async () => {
  await withTmpDir(async (dir) => {
    const orders = new OrderStore(`${dir}/orders.json`);
    orders.create({
      order_id: "order-1",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Test shop",
      request_text: "whatever",
      virtual_now: "2026-01-01T00:00:00Z",
    });
    const registry = new VersionRegistry();
    const calls: unknown[] = [];

    await runKnownEngineJob({
      orderId: "order-1",
      productId: "product-1",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
      requestText: "whatever",
      dataDir: dir,
      engine: { moldVersion: stubMold.version, mold: stubMold, decide: stubDecide },
      orders,
      registry,
      buildServicesForOrder: () => buildFakeServices(),
      paths: knownEngineJobPaths(dir, "product-1"),
      deps: {
        ...noopDiscoveryDeps,
        markBuildComplete: async (world, orderId, release) => {
          calls.push({ world, orderId, release });
        },
      },
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
      orderId: "order-1",
      release: { version: "test-v1" },
    });

    const order = orders.get("order-1");
    assert.equal(order?.state, "live");
    assert.equal(order?.stage, "serving_traffic");

    assert.equal(registry.liveVersionId("product-1"), "product-1@test-v1");
    assert.equal(registry.hasVersion("product-1", "product-1@test-v1"), true);
  });
});

test("known-engine job: markBuildComplete throwing records a failed order, never a false live", async () => {
  await withTmpDir(async (dir) => {
    const orders = new OrderStore(`${dir}/orders.json`);
    orders.create({
      order_id: "order-2",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Test shop",
      request_text: "whatever",
      virtual_now: "2026-01-01T00:00:00Z",
    });
    const registry = new VersionRegistry();

    await runKnownEngineJob({
      orderId: "order-2",
      productId: "product-2",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
      requestText: "whatever",
      dataDir: dir,
      engine: { moldVersion: stubMold.version, mold: stubMold, decide: stubDecide },
      orders,
      registry,
      buildServicesForOrder: () => buildFakeServices(),
      paths: knownEngineJobPaths(dir, "product-2"),
      deps: {
        ...noopDiscoveryDeps,
        markBuildComplete: async () => {
          throw new Error("world unreachable");
        },
      },
    });

    const order = orders.get("order-2");
    assert.equal(order?.state, "failed");
    assert.equal(order?.stage, "known_engine_job_error");
    assert.equal(registry.liveVersionId("product-2"), undefined);
    assert.equal(registry.liveVersionId("order-2"), undefined);
    assert.match(order?.note ?? "", /world unreachable/);
  });
});

test("known-engine job: runs real discovery before shipping, logged to conversations/", async () => {
  await withTmpDir(async (dir) => {
    const orders = new OrderStore(`${dir}/orders.json`);
    orders.create({
      order_id: "order-3",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Test shop",
      request_text: "whatever",
      virtual_now: "2026-01-01T00:00:00Z",
    });
    const registry = new VersionRegistry();
    const askedQuestions: string[] = [];

    await runKnownEngineJob({
      orderId: "order-3",
      productId: "product-3",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
      requestText: "we sell outdoor gear",
      dataDir: dir,
      engine: { moldVersion: stubMold.version, mold: stubMold, decide: stubDecide },
      orders,
      registry,
      buildServicesForOrder: () => buildFakeServices(),
      paths: knownEngineJobPaths(dir, "product-3"),
      deps: {
        markBuildComplete: async () => {},
        runDiscovery: async (opts) => {
          // Exercise the real worldClient the job built, proving it's wired through.
          const brief = await opts.worldClient.getBrief();
          for (const person of brief.people) {
            askedQuestions.push(await opts.worldClient.ask(person.personId, "q"));
          }
          return {
            version: opts.moldVersion,
            createdAt: "2026-01-01T00:00:00Z",
            money: {} as never,
            policy: {} as never,
            windowOverrides: [],
            success: {} as never,
            systems: {} as never,
          };
        },
        createWorldClient: (creds, requestText) => ({
          getBrief: async () => ({
            requestText: requestText ?? "",
            people: [
              { personId: "rosa", role: "ops" },
              { personId: "tomas", role: "finance" },
            ],
          }),
          ask: async () => "an answer",
        }),
      },
    });

    assert.deepEqual(askedQuestions, ["an answer", "an answer"]);
    const order = orders.get("order-3");
    assert.equal(order?.state, "live", "discovery running for real must not block shipping");
  });
});

test("known-engine job: a discovery failure is logged but never blocks shipping the known engine", async () => {
  await withTmpDir(async (dir) => {
    const orders = new OrderStore(`${dir}/orders.json`);
    orders.create({
      order_id: "order-4",
      run_id: "run-1",
      kind: "new_product",
      client_name: "Test shop",
      request_text: "whatever",
      virtual_now: "2026-01-01T00:00:00Z",
    });
    const registry = new VersionRegistry();

    await runKnownEngineJob({
      orderId: "order-4",
      productId: "product-4",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
      requestText: "whatever",
      dataDir: dir,
      engine: { moldVersion: stubMold.version, mold: stubMold, decide: stubDecide },
      orders,
      registry,
      buildServicesForOrder: () => buildFakeServices(),
      paths: knownEngineJobPaths(dir, "product-4"),
      deps: {
        ...noopDiscoveryDeps,
        markBuildComplete: async () => {},
        runDiscovery: async () => {
          throw new Error("ask_person returned an unexpected shape");
        },
      },
    });

    const order = orders.get("order-4");
    assert.equal(order?.state, "live");
    assert.equal(registry.liveVersionId("product-4"), "product-4@test-v1");
  });
});
