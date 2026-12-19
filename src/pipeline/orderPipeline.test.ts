import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailChecks } from "../checks/haldenTrailChecks.js";
import { buildFakeServices } from "../services/fakeServices.js";
import { OrderStore } from "../orders.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import type { WorldBrief, WorldClient } from "../discovery/types.js";
import type { StageRunner, StageRunResult } from "../stageLoop/types.js";
import { runOrderPipeline } from "./orderPipeline.js";
import type { WorldClientFactory } from "./discoveryJob.js";
import type { ChecksRegistry, ReleaseJobDeps } from "./releaseJob.js";
import type { RepoHost } from "../productHome/types.js";

function newOrderStore(): { orders: OrderStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "order-pipeline-test-"));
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
      return "ask Rosa"; // terse/unparseable on purpose — every field defaults, as in discoveryJob.test.ts
    },
  };
}

function stageResult(overrides: Partial<StageRunResult>): StageRunResult {
  return {
    harness: "fake",
    model: "fake-model",
    tokensIn: 10,
    tokensOut: 10,
    costUsd: 0.001,
    outcome: "pass",
    output: {},
    ...overrides,
  };
}

const passingRunner: StageRunner = async (req) => {
  if (req.stage === "implement") return stageResult({ commit: "commit-good" });
  return stageResult({});
};

function createOrder(orders: OrderStore, orderId: string): void {
  orders.create({
    order_id: orderId,
    run_id: "run-1",
    kind: "new_product",
    client_name: "Halden Trail",
    request_text: "Automate our returns.",
    virtual_now: "2026-01-01T00:00:00Z",
  });
}

test("end to end: discovery succeeds, release job runs, the gate passes, and deployment goes live", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-1");
    const worldClientFactory: WorldClientFactory = () => scriptedWorldClient();
    const checksRegistry: ChecksRegistry = { "halden-trail": haldenTrailChecks };
    const releaseDeps: ReleaseJobDeps = {
      runner: passingRunner,
      resolveCandidate: async () => decide,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    };
    const registry = new VersionRegistry();

    await runOrderPipeline({
      orderId: "order-1",
      productId: "halden-trail",
      clientName: "Test Client",
      virtualNow: "2026-01-01T00:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
      orders,
      worldClientFactory,
      checksRegistry,
      dataDir: dir,
      releaseDeps,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
    });

    const record = orders.get("order-1");
    assert.equal(record?.state, "live");
    assert.equal(record?.release?.commit_sha, "commit-good");

    const live = registry.captureLive("halden-trail");
    assert.ok(live, "the pipeline should have put a version live");
    live?.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("discovery fails: the release job never runs at all", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-2");
    const failingWorldClientFactory: WorldClientFactory = () => ({
      async getBrief(): Promise<WorldBrief> {
        throw new Error("connection refused");
      },
      async ask() {
        throw new Error("connection refused");
      },
    });

    let releaseRunnerCalled = false;
    const releaseDeps: ReleaseJobDeps = {
      runner: async () => {
        releaseRunnerCalled = true;
        return stageResult({});
      },
      resolveCandidate: async () => decide,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    };

    await runOrderPipeline({
      orderId: "order-2",
      productId: "halden-trail",
      clientName: "Test Client",
      virtualNow: "2026-01-01T00:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
      orders,
      worldClientFactory: failingWorldClientFactory,
      checksRegistry: { "halden-trail": haldenTrailChecks },
      dataDir: dir,
      releaseDeps,
      registry: new VersionRegistry(),
      buildServicesForProduct: () => buildFakeServices(),
    });

    const record = orders.get("order-2");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "discovery_failed");
    assert.equal(releaseRunnerCalled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("discovery succeeds but the product_id has no checks registered: release job fails honestly", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-3");
    const worldClientFactory: WorldClientFactory = () => scriptedWorldClient();

    await runOrderPipeline({
      orderId: "order-3",
      productId: "product-random-xyz",
      clientName: "Test Client",
      virtualNow: "2026-01-01T00:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
      orders,
      worldClientFactory,
      checksRegistry: { "halden-trail": haldenTrailChecks },
      dataDir: dir,
      // releaseDeps omitted — irrelevant, since no checks are registered for this product_id.
      registry: new VersionRegistry(),
      buildServicesForProduct: () => buildFakeServices(),
    });

    const record = orders.get("order-3");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "no_checks_registered");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("productHome path: the same StageRunner is wired as both runner and independentReviewer, so a 'review' stage call actually happens", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-4");
    const worldClientFactory: WorldClientFactory = () => scriptedWorldClient();
    const checksRegistry: ChecksRegistry = { "product-review-test": haldenTrailChecks };

    const stagesSeen: string[] = [];
    const trackedRunner: StageRunner = async (req) => {
      stagesSeen.push(req.stage);
      if (req.stage === "implement") return stageResult({ commit: "commit-good" });
      return stageResult({});
    };

    const cloneCalls: { url: string; destDir: string }[] = [];
    const repoHost: RepoHost = {
      async createRepo(opts) {
        return { url: `https://github.example/${opts.owner}/${opts.name}` };
      },
      async pushFiles(opts) {
        return { commitShas: opts.files.map((_, i) => `sha-${i}`) };
      },
    };

    await runOrderPipeline({
      orderId: "order-4",
      productId: "product-review-test",
      clientName: "Test Client",
      virtualNow: "2026-01-01T00:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
      orders,
      worldClientFactory,
      checksRegistry,
      dataDir: dir,
      releaseDeps: { runner: trackedRunner, resolveCandidate: async () => decide, config: { maxLoopIterations: 5, budgetUsd: 10 } },
      registry: new VersionRegistry(),
      buildServicesForProduct: () => buildFakeServices(),
      productHome: {
        repoHost,
        owner: "test-owner",
        workDirsRoot: join(dir, "workdirs"),
        cloneRepo: async (opts) => {
          cloneCalls.push(opts);
        },
        buildRunner: () => trackedRunner,
        buildResolver: () => async () => decide,
      },
    });

    assert.ok(cloneCalls.length === 1, "product-home cloning must actually run on this path");
    assert.ok(stagesSeen.includes("review"), "the independent reviewer must actually be called, not silently skipped");
    const record = orders.get("order-4");
    assert.equal(record?.state, "live");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
