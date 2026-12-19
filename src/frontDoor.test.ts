/**
 * End-to-end test of the real `deliver` MCP tool itself — through the actual
 * buildFrontDoorServer/Zod schema, not just the orchestration code underneath it
 * (ticketing/process.test.ts covers that level). This is the seam that broke live: the ticket-
 * payload schema this file registers is what rejected every real ticket this run as "malformed"
 * before processTicketCreated ever ran. Sending the exact real payload shape Sim Hours uses
 * ({order_id, ticket_id}, nothing else) through the real tool call path is what would have
 * caught that bug locally, before spending a real attempt on it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFrontDoorServer, type PipelineConfig } from "./frontDoor.js";
import { buildInProcessDispatcher } from "./relay/dispatcher.js";
import { IdempotencyStore } from "./idempotency.js";
import { OrderStore } from "./orders.js";
import { haldenTrailV1 } from "./policy/molds/haldenTrail.js";
import { buildFakeServices } from "./services/fakeServices.js";
import { OutstandingStore } from "./ticketing/outstanding.js";
import { VersionRegistry } from "./traffic/versionRegistry.js";

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "frontdoor-e2e-"));
  const idempotency = new IdempotencyStore(join(dir, "idempotency.json"));
  const orders = new OrderStore(join(dir, "orders.json"));
  const registry = new VersionRegistry();
  const services = buildFakeServices();
  const { decide } = await import("./policy/engine.js");
  registry.deploy("halden-trail", {
    versionId: "halden-trail-v1",
    moldVersion: haldenTrailV1.version,
    mold: haldenTrailV1,
    decide,
    services,
    outstanding: new OutstandingStore(join(dir, "outstanding.json")),
  });
  registry.goLive("halden-trail", "halden-trail-v1");

  const pipeline: PipelineConfig = {
    worldClientFactory: () => {
      throw new Error("not used in this test");
    },
    dataDir: dir,
    checksRegistry: {},
    registry,
    buildServicesForProduct: () => services,
  };

  const server = buildFrontDoorServer(
    { name: "test-harness", version: "0.0.1", repoUrl: "", harnesses: [], models: [] },
    idempotency,
    orders,
    pipeline,
  );
  return { dir, services, server, orders };
}

test("deliver accepts the real minimal ticket.created payload — {order_id, ticket_id}, nothing else", async () => {
  const { dir, services, server } = await setup();
  try {
    services.helpDesk.seedTicket({
      ticketId: "TK-1",
      customerId: "cust-1",
      orderId: "HO-1",
      text: "Please refund this, I don't want it anymore.",
      status: "open",
      mergedInto: null,
    });
    services.payments.seedOrder("HO-1", {
      orderId: "HO-1",
      customerId: "cust-1",
      customerEmail: "a@b.test",
      deliveryDate: "2026-12-01",
      itemPricePaidCents: 18000,
      shippingFeePaidCents: 0,
      alreadyRefundedCents: 0,
      isFinalSale: false,
      isGift: false,
      hasOpenPaymentDispute: false,
      lineId: "line-1",
    });

    const dispatch = await buildInProcessDispatcher(server);
    const result = await dispatch("deliver", {
      product_id: "halden-trail",
      request_id: "msg-1",
      kind: "ticket.created",
      virtual_now: "2026-12-14T00:00:00Z",
      payload: { order_id: "HO-1", ticket_id: "TK-1" },
    });

    assert.equal(result.error, undefined, "deliver must not reply a tool_error for a well-formed real payload");
    const output = result.output as { status: string; summary: string };
    assert.equal(output.status, "handled");
    assert.doesNotMatch(output.summary, /Malformed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C.8 — a consistency re-send (same facts, a new request_id) gets the identical decision", async () => {
  const { dir, services, server } = await setup();
  try {
    services.helpDesk.seedTicket({
      ticketId: "TK-consistency",
      customerId: "cust-2",
      orderId: "HO-2",
      text: "Final sale item, changed my mind.",
      status: "open",
      mergedInto: null,
    });
    services.payments.seedOrder("HO-2", {
      orderId: "HO-2",
      customerId: "cust-2",
      customerEmail: "c@d.test",
      deliveryDate: "2026-12-10",
      itemPricePaidCents: 2000,
      shippingFeePaidCents: 0,
      alreadyRefundedCents: 0,
      isFinalSale: true,
      isGift: false,
      hasOpenPaymentDispute: false,
      lineId: "line-2",
    });

    const dispatch = await buildInProcessDispatcher(server);
    const payload = { order_id: "HO-2", ticket_id: "TK-consistency" };
    const first = await dispatch("deliver", {
      product_id: "halden-trail",
      request_id: "msg-first",
      kind: "ticket.created",
      virtual_now: "2026-12-14T00:00:00Z",
      payload,
    });
    const resend = await dispatch("deliver", {
      product_id: "halden-trail",
      request_id: "msg-resend-under-a-new-id",
      kind: "ticket.created",
      virtual_now: "2026-12-14T00:00:00Z",
      payload,
    });

    const firstOutput = first.output as { status: string; summary: string };
    const resendOutput = resend.output as { status: string; summary: string };
    assert.equal(firstOutput.status, resendOutput.status, "same underlying facts must reach the same decision under a different id");
    assert.equal(firstOutput.summary, resendOutput.summary);
    assert.equal(services.helpDesk.calls.filter(c => c.method === "reply").length, 1);
    const conflict = await dispatch("deliver", {
      product_id:"halden-trail", request_id:"msg-first", kind:"ticket.created",
      virtual_now:"2026-12-14T00:00:00Z", payload:{...payload, ticket_id:"other"},
    });
    assert.match((conflict.output as {summary:string}).summary, /Conflicting/);
    assert.equal(services.helpDesk.calls.filter(c => c.method === "reply").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deliver on an unknown ticket_id answers rejected cleanly, not a tool_error", async () => {
  const { dir, server } = await setup();
  try {
    const dispatch = await buildInProcessDispatcher(server);
    const result = await dispatch("deliver", {
      product_id: "halden-trail",
      request_id: "msg-2",
      kind: "ticket.created",
      virtual_now: "2026-12-14T00:00:00Z",
      payload: { order_id: "HO-unknown", ticket_id: "TK-unknown" },
    });

    assert.equal(result.error, undefined);
    const output = result.output as { status: string };
    assert.equal(output.status, "rejected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Factory transport stub replays a request across metadata changes only in rehearsal mode",async()=>{
  const {dir,orders,server}=await setup();
  const previous=process.env.HARNESS_FACTORY_REHEARSAL;
  try{
    process.env.HARNESS_FACTORY_REHEARSAL="1";
    const virtual_now="2026-12-19T00:00:00Z";
    const entry=orders.create({run_id:"test",order_id:"first",kind:"new_product",virtual_now,
      client_name:"test",request_text:"test"});
    orders.update("first",{stage:"contract_stub",state:"live",workflow:{version:"contract-stub-test",routes:[]}});
    const dispatch=await buildInProcessDispatcher(server);
    const args={product_id:entry.product_id,run_id:"test",kind:"ticket.created",virtual_now,request_id:"same"};
    const first=await dispatch("deliver",{...args,payload:{attempt:1}});
    assert.equal((first.output as {status:string}).status,"handled");
    assert.deepEqual(await dispatch("deliver",{...args,payload:{attempt:2}}),first);
    const conflict=await dispatch("deliver",{...args,kind:"schedule.daily",payload:{}});
    assert.equal((conflict.output as {status:string}).status,"rejected");
    delete process.env.HARNESS_FACTORY_REHEARSAL;
    const regular=await dispatch("deliver",{...args,payload:{attempt:3}});
    assert.equal((regular.output as {status:string}).status,"rejected");
  }finally{
    if(previous===undefined)delete process.env.HARNESS_FACTORY_REHEARSAL;
    else process.env.HARNESS_FACTORY_REHEARSAL=previous;
    rmSync(dir,{recursive:true,force:true});
  }
});
