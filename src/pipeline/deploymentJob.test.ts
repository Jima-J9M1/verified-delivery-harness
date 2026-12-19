import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { buildFakeServices } from "../services/fakeServices.js";
import { OrderStore } from "../orders.js";
import { VersionRegistry } from "../traffic/versionRegistry.js";
import { deploymentJobPaths, runDeploymentJob } from "./deploymentJob.js";

function newOrderStore(): { orders: OrderStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "deployment-job-test-"));
  return { orders: new OrderStore(join(dir, "orders.json")), dir };
}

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

test("a healthy candidate goes live: order reaches live, version is registered and the pointer flips", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-1");
    const registry = new VersionRegistry();

    await runDeploymentJob({
      orderId: "order-1",
      productId: "halden-trail",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      commit: "abc123def456",
      orders,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      paths: deploymentJobPaths(dir, "halden-trail", "abc123def456"),
    });

    const record = orders.get("order-1");
    assert.equal(record?.state, "live");
    assert.equal(record?.stage, "serving_traffic");
    assert.equal(record?.release?.commit_sha, "abc123def456");

    const live = registry.captureLive("halden-trail");
    assert.ok(live, "the deployed version should now be live");
    assert.match(live!.versionId, /^halden-trail@/);
    live?.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unhealthy candidate (throws) fails before ever going live", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-2");
    const registry = new VersionRegistry();
    const throwingDecide = () => {
      throw new Error("candidate is broken");
    };

    await runDeploymentJob({
      orderId: "order-2",
      productId: "halden-trail",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide: throwingDecide,
      commit: "bad000bad000",
      orders,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      paths: deploymentJobPaths(dir, "halden-trail", "bad000bad000"),
    });

    const record = orders.get("order-2");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "health_check_failed");
    assert.match(record?.note ?? "", /candidate is broken/);
    assert.equal(registry.captureLive("halden-trail"), undefined, "nothing should have gone live");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deploying a second version for the same product schedules the old one's teardown", async () => {
  const { orders, dir } = newOrderStore();
  try {
    createOrder(orders, "order-3a");
    createOrder(orders, "order-3b");
    const registry = new VersionRegistry();

    await runDeploymentJob({
      orderId: "order-3a",
      productId: "halden-trail",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      commit: "aaa111firstcommit",
      orders,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      paths: deploymentJobPaths(dir, "halden-trail", "aaa111firstcommit"),
    });
    const firstVersionId = registry.liveVersionId("halden-trail");
    assert.ok(firstVersionId);

    // An in-flight call against the first version, started before the second deployment.
    const inFlight = registry.captureLive("halden-trail");

    await runDeploymentJob({
      orderId: "order-3b",
      productId: "halden-trail",
      moldVersion: haldenTrailV1.version,
      mold: haldenTrailV1,
      decide,
      commit: "bbb222secondcommit",
      orders,
      registry,
      buildServicesForProduct: () => buildFakeServices(),
      paths: deploymentJobPaths(dir, "halden-trail", "bbb222secondcommit"),
    });

    // The old version must still exist — its in-flight call hasn't finished yet.
    assert.equal(registry.hasVersion("halden-trail", firstVersionId!), true);
    inFlight?.release();
    assert.equal(registry.hasVersion("halden-trail", firstVersionId!), false, "torn down once drained");

    const newLive = registry.captureLive("halden-trail");
    assert.notEqual(newLive?.versionId, firstVersionId);
    newLive?.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
