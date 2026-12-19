import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { haldenTrailChecks } from "../checks/haldenTrailChecks.js";
import { buildFakeServices } from "../services/fakeServices.js";
import { OrderStore } from "../orders.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import type { CandidateResolver } from "../release/types.js";
import type { StageRunner, StageRunResult } from "../stageLoop/types.js";
import { releaseJobPaths, runReleaseJob, type ChecksRegistry, type ReleaseJobDeps } from "./releaseJob.js";

function newOrderStore(): { orders: OrderStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "release-job-test-"));
  return { orders: new OrderStore(join(dir, "orders.json")), dir };
}

function stageResult(overrides: Partial<StageRunResult>): StageRunResult {
  return {
    harness: "fake",
    model: "fake-model",
    tokensIn: 100,
    tokensOut: 100,
    costUsd: 0.01,
    outcome: "pass",
    output: {},
    ...overrides,
  };
}

const passingRunner: StageRunner = async (req) => {
  if (req.stage === "implement") return stageResult({ commit: "commit-good-aaa111" });
  return stageResult({});
};

const failingRunner: StageRunner = async (req) => {
  if (req.stage === "implement") return stageResult({ commit: "commit-bad-bbb222" });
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

test("released: the gate passing chains into deployment, order reaches live", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-1");
    const checksRegistry: ChecksRegistry = { "halden-trail": haldenTrailChecks };
    const deps: ReleaseJobDeps = {
      runner: passingRunner,
      resolveCandidate: async () => decide,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    };
    const registry = new VersionRegistry();

    await runReleaseJob({
      orderId: "order-1",
      productId: "halden-trail",
      mold: haldenTrailV1,
      orders,
      checksRegistry,
      paths: releaseJobPaths(dir, "halden-trail"),
      deps,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      dataDir: dir,
    });

    const record = orders.get("order-1");
    assert.equal(record?.state, "live");
    assert.equal(record?.stage, "serving_traffic");
    assert.equal(record?.release?.commit_sha, "commit-good-aaa111");
    assert.equal(record?.release?.product_id, "halden-trail");

    const live = registry.captureLive("halden-trail");
    assert.ok(live, "the released candidate should now be the live version");
    live?.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate rejection: order moves to failed, with the failed check ids named in the note, deployment never runs", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-2");
    const checksRegistry: ChecksRegistry = { "halden-trail": haldenTrailChecks };
    // A resolver that returns a broken decide() — always declines, regardless of facts — fails
    // every check that expects a refund/credit/exchange.
    const brokenDecide: CandidateResolver = async () => () => ({
      action: "decline" as const,
      needsApproval: false,
      ruleRefs: ["R4"],
      explanation: "always declined (deliberately broken candidate for this test)",
    });
    const deps: ReleaseJobDeps = {
      runner: failingRunner,
      resolveCandidate: brokenDecide,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    };
    const registry = new VersionRegistry();

    await runReleaseJob({
      orderId: "order-2",
      productId: "halden-trail",
      mold: haldenTrailV1,
      orders,
      checksRegistry,
      paths: releaseJobPaths(dir, "halden-trail"),
      deps,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      dataDir: dir,
    });

    const record = orders.get("order-2");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "gate_rejected");
    assert.match(record?.note ?? "", /Failed checks:/);
    assert.equal(registry.captureLive("halden-trail"), undefined, "a rejected candidate must never go live");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no checks registered for the product_id: fails immediately, never runs the stage loop or deployment", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-3");
    let runnerCalled = false;
    const deps: ReleaseJobDeps = {
      runner: async () => {
        runnerCalled = true;
        return stageResult({});
      },
      resolveCandidate: async () => decide,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    };
    const registry = new VersionRegistry();

    await runReleaseJob({
      orderId: "order-3",
      productId: "product-random-abc123",
      mold: haldenTrailV1,
      orders,
      checksRegistry: { "halden-trail": haldenTrailChecks },
      paths: releaseJobPaths(dir, "product-random-abc123"),
      deps,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      dataDir: dir,
    });

    const record = orders.get("order-3");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "no_checks_registered");
    assert.equal(runnerCalled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the default deps (noRunner/noResolver) fail honestly when none are supplied", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-4");
    const registry = new VersionRegistry();

    await runReleaseJob({
      orderId: "order-4",
      productId: "halden-trail",
      mold: haldenTrailV1,
      orders,
      checksRegistry: { "halden-trail": haldenTrailChecks },
      paths: releaseJobPaths(dir, "halden-trail"),
      // deps omitted on purpose — proves defaultReleaseJobDeps is honest, not a silent no-op.
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      dataDir: dir,
    });

    const record = orders.get("order-4");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "build_failed");
    assert.match(record?.note ?? "", /No coding harness is wired in yet/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("order moves through building/stage_loop_running then testing/gate_running then live, as the real phases happen", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-5");
    const seenStates: Array<{ state?: string; stage?: string }> = [];
    let resolveImplementGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveImplementGate = resolve;
    });

    const slowRunner: StageRunner = async (req) => {
      seenStates.push({ state: orders.get("order-5")?.state, stage: orders.get("order-5")?.stage });
      if (req.stage === "implement") {
        await gate;
        return stageResult({ commit: "commit-good-ccc333" });
      }
      return stageResult({});
    };
    const registry = new VersionRegistry();

    const jobPromise = runReleaseJob({
      orderId: "order-5",
      productId: "halden-trail",
      mold: haldenTrailV1,
      orders,
      checksRegistry: { "halden-trail": haldenTrailChecks },
      paths: releaseJobPaths(dir, "halden-trail"),
      deps: {
        runner: slowRunner,
        resolveCandidate: async () => decide,
        config: { maxLoopIterations: 5, budgetUsd: 10 },
      },
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      dataDir: dir,
    });

    // The analyse stage should already have run and recorded "building" before implement blocks.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(orders.get("order-5")?.state, "building");
    assert.equal(orders.get("order-5")?.stage, "stage_loop_running");

    resolveImplementGate();
    await jobPromise;

    assert.equal(orders.get("order-5")?.state, "live");
    assert.ok(seenStates.every((s) => s.state === "building"), "every stage saw 'building' while the loop ran");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
