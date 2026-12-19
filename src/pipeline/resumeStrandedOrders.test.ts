/**
 * resumeStrandedOrders itself is tested with an injected fake `dispatch` — it only needs to
 * prove the *filtering* is right (which orders get re-dispatched, which don't), not re-prove
 * dispatchOrder's own branching (that's exercised already, unchanged, by every existing test
 * that goes through submit_order: frontDoor.test.ts, orderPipeline.test.ts, etc. — this file's
 * refactor moved that logic, it didn't rewrite it). The real-restart shape is proven below by
 * reopening a fresh OrderStore on the same file path, exactly as a new process would.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OrderStore, type OrderRecord } from "../orders.js";
import type { PipelineConfig } from "../frontDoor.js";
import { resumeStrandedOrders } from "./resumeStrandedOrders.js";

function fakePipeline(): PipelineConfig {
  return {
    worldClientFactory: () => {
      throw new Error("not used in this test");
    },
    dataDir: "/unused",
    checksRegistry: {},
    registry: undefined as never,
    buildServicesForProduct: () => {
      throw new Error("not used in this test");
    },
  };
}

test("resumes every order not yet live or failed, across a real process restart (fresh OrderStore on the same file)", () => {
  const dir = mkdtempSync(join(tmpdir(), "resume-stranded-"));
  try {
    const ordersPath = join(dir, "orders.json");

    // First "process": create four orders and move them to the states a restart could land on.
    const firstProcess = new OrderStore(ordersPath);
    const stranded1 = firstProcess.create({
      order_id: "order-building",
      run_id: "run-1",
      kind: "new_product",
      client_name: "acme",
      request_text: "build us a thing",
      virtual_now: "2026-12-18T00:00:00Z",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
    });
    firstProcess.update(stranded1.order_id, { state: "building" });

    const stranded2 = firstProcess.create({
      order_id: "order-discovering",
      run_id: "run-1",
      kind: "new_product",
      client_name: "acme",
      request_text: "build us another thing",
      virtual_now: "2026-12-18T00:00:00Z",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
    });
    firstProcess.update(stranded2.order_id, { state: "discovering" });

    const live = firstProcess.create({
      order_id: "order-live",
      run_id: "run-1",
      kind: "new_product",
      client_name: "acme",
      request_text: "already shipped",
      virtual_now: "2026-12-18T00:00:00Z",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
    });
    firstProcess.update(live.order_id, { state: "live" });

    const failed = firstProcess.create({
      order_id: "order-failed",
      run_id: "run-1",
      kind: "new_product",
      client_name: "acme",
      request_text: "already gave up",
      virtual_now: "2026-12-18T00:00:00Z",
      world: { mcpUrl: "https://example.test/mcp", factoryToken: "tok" },
    });
    firstProcess.update(failed.order_id, { state: "failed" });

    // Second "process": a fresh OrderStore instance reading the same persisted file — exactly
    // what happens on a real restart, not a continuation of the first process's in-memory state.
    const secondProcess = new OrderStore(ordersPath);
    const dispatched: OrderRecord[] = [];
    const resumed = resumeStrandedOrders(secondProcess, fakePipeline(), (record) => {
      dispatched.push(record);
    });

    assert.deepEqual(
      resumed.map((r) => r.order_id).sort(),
      ["order-building", "order-discovering"],
    );
    assert.deepEqual(
      dispatched.map((r) => r.order_id).sort(),
      ["order-building", "order-discovering"],
    );
    // The persisted world credentials survived the restart — dispatchOrder needs these to
    // actually resume the job, not just know the order exists.
    for (const record of dispatched) {
      assert.deepEqual(record.world, { mcpUrl: "https://example.test/mcp", factoryToken: "tok" });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty order store resumes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "resume-stranded-empty-"));
  try {
    const orders = new OrderStore(join(dir, "orders.json"));
    let dispatchCalls = 0;
    const resumed = resumeStrandedOrders(orders, fakePipeline(), () => {
      dispatchCalls++;
    });
    assert.equal(resumed.length, 0);
    assert.equal(dispatchCalls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import {orderKey} from "../idempotency.js";
test("legacy order records and scoped updates survive reused IDs across restarts",()=>{
  const dir=mkdtempSync(join(tmpdir(),"scope-"));
  try{
    const file=join(dir,"orders.json");
    const input={kind:"new_product" as const,order_id:"shared",client_name:"test",request_text:"test",virtual_now:"now"};
    const old=new OrderStore(file).create({...input,run_id:"alpha"});
    writeFileSync(file,JSON.stringify({shared:old}));
    const store=new OrderStore(file);
    const beta=store.create({...input,run_id:"beta"});
    store.forRun("beta").update("shared",{state:"testing"});
    store.forRun("alpha").update("shared",{state:"live"});
    const disk=new OrderStore(file);
    assert.equal(disk.get("shared"),undefined);
    assert.equal(disk.get("shared","alpha")?.state,"live");
    assert.equal(disk.get("shared","beta")?.state,"testing");
    assert.equal(disk.get("shared","beta")?.product_id,beta.product_id);
    assert.notEqual(orderKey("a:b","c"),orderKey("a","b:c"));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
