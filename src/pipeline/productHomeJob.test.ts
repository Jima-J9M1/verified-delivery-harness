import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { OrderStore } from "../orders.js";
import { runProductHomeJob } from "./productHomeJob.js";
import type { RepoHost } from "../productHome/types.js";

function newOrderStore(): { orders: OrderStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "product-home-job-test-"));
  return { orders: new OrderStore(join(dir, "orders.json")), dir };
}

function scriptedHost(): RepoHost {
  return {
    async createRepo(opts) {
      return { url: `https://github.example/${opts.owner}/${opts.name}` };
    },
    async pushFiles(opts) {
      return { commitShas: opts.files.map((_, i) => `sha-${i}`) };
    },
  };
}

test("creates the repo and clones it, recording the workDir onto the order", async () => {
  const { orders, dir } = newOrderStore();
  try {
    const cloneCalls: { url: string; destDir: string }[] = [];
    orders.create({
      order_id: "order-1",
      run_id: "run-1",
      kind: "new_product",
      product_id: "product-abc",
      client_name: "Unseen Client",
      request_text: "...",
      virtual_now: "2026-12-19T06:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
    });

    const workDir = await runProductHomeJob({
      orderId: "order-1",
      productId: "product-abc",
      clientName: "Unseen Client",
      mold: haldenTrailV1,
      createdAt: "2026-12-19T06:00:00Z",
      orders,
      deps: {
        repoHost: scriptedHost(),
        owner: "test-owner",
        workDirsRoot: `${dir}/workdirs`,
        cloneRepo: async (opts) => {
          cloneCalls.push(opts);
        },
      },
    });

    assert.equal(workDir, `${dir}/workdirs/product-abc`);
    assert.equal(cloneCalls.length, 1);
    assert.equal(cloneCalls[0]!.url, "https://github.example/test-owner/product-abc");
    assert.equal(cloneCalls[0]!.destDir, `${dir}/workdirs/product-abc`);

    const record = orders.get("order-1");
    assert.equal(record?.state, "building");
    assert.equal(record?.stage, "product_home_created");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repo creation failing records a failed order and returns null, never calling cloneRepo", async () => {
  const { orders, dir } = newOrderStore();
  try {
    let cloneCalled = false;
    orders.create({
      order_id: "order-2",
      run_id: "run-2",
      kind: "new_product",
      product_id: "product-xyz",
      client_name: "Unseen Client",
      request_text: "...",
      virtual_now: "2026-12-19T06:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
    });

    const workDir = await runProductHomeJob({
      orderId: "order-2",
      productId: "product-xyz",
      clientName: "Unseen Client",
      mold: haldenTrailV1,
      createdAt: "2026-12-19T06:00:00Z",
      orders,
      deps: {
        repoHost: {
          async createRepo() {
            throw new Error("GitHub API 403");
          },
          async pushFiles() {
            throw new Error("unreachable");
          },
        },
        owner: "test-owner",
        workDirsRoot: `${dir}/workdirs`,
        cloneRepo: async () => {
          cloneCalled = true;
        },
      },
    });

    assert.equal(workDir, null);
    assert.equal(cloneCalled, false);
    const record = orders.get("order-2");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "product_home_failed");
    assert.match(record?.note ?? "", /GitHub API 403/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cloning failing after a successful repo creation records a distinct failure stage", async () => {
  const { orders, dir } = newOrderStore();
  try {
    orders.create({
      order_id: "order-3",
      run_id: "run-3",
      kind: "new_product",
      product_id: "product-clone-fail",
      client_name: "Unseen Client",
      request_text: "...",
      virtual_now: "2026-12-19T06:00:00Z",
      world: { mcpUrl: "https://world.example/mcp", factoryToken: "secret" },
    });

    const workDir = await runProductHomeJob({
      orderId: "order-3",
      productId: "product-clone-fail",
      clientName: "Unseen Client",
      mold: haldenTrailV1,
      createdAt: "2026-12-19T06:00:00Z",
      orders,
      deps: {
        repoHost: scriptedHost(),
        owner: "test-owner",
        workDirsRoot: `${dir}/workdirs`,
        cloneRepo: async () => {
          throw new Error("git clone failed: authentication failed");
        },
      },
    });

    assert.equal(workDir, null);
    const record = orders.get("order-3");
    assert.equal(record?.state, "failed");
    assert.equal(record?.stage, "product_home_clone_failed");
    assert.match(record?.note ?? "", /authentication failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
