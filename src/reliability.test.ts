import { reconcile } from "./reconcile.js";
import { ApprovalGuard } from "./workflow/approvalGuard.js";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { RuntimeStore } from "./storage.js";
import { IdempotencyStore } from "./idempotency.js";
import { OrderStore, type OrderRecord } from "./orders.js";
import { normalizeResponse, ticketFields } from "./discovery/responses.js";
import { restoreShift, shiftDelivery } from "./workflow/shift.js";
import { runRelayLoop } from "./relay/relayLoop.js";
import type { InboxItem } from "./relay/types.js";

function sandbox(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),"delivery-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
const msg:InboxItem={kind:"call",tool:"deliver",run_id:"one",message_id:"m1",args:{id:"t"}};

test("outer-only ticket text survives nested records, conflicting facts stop processing",()=>{
  const a={text:"Swap please",ticket_id:"t",ticket:{text:" ",order_id:"o"}};
  const b=normalizeResponse("helpdesk_get_ticket",a,{ticket_id:"t"}) as any;
  assert.equal(b.text,b.ticket.text);
  assert.equal(b.ticket.text,"Swap please");
  assert.equal(b.order_id,"o");
  assert.throws(()=>ticketFields({...a,order_id:"different"}),/Conflicting/);
  assert.throws(()=>ticketFields({...a,text:42}),/Invalid/);
  assert.throws(()=>ticketFields(a,"other"),/Unexpected/);
  assert.throws(()=>ticketFields({...a,ticket:{text:"Other"}}),/Conflicting/);
});

test("SQLite imports legacy orders and receipts once, preserves updates and excludes a second writer",async t=>{
  const dir=sandbox(t),path=join(dir,"orders.json"),file=join(dir,"idempotency-store.json");
  const legacy=new OrderStore(path);
  legacy.create({run_id:"r",order_id:"o",kind:"new_product",client_name:"x",request_text:"demo",virtual_now:"0"});
  await new IdempotencyStore(file).getOrCompute("old",async()=>7);
  const first=new RuntimeStore(dir);
  assert.throws(()=>new RuntimeStore(dir),/locked/);
  new OrderStore(path,undefined,undefined,first).forRun("r").update("o",{state:"live"});
  await new IdempotencyStore(file,first).getOrCompute("new",async()=>8);
  first.close();
  const next=new RuntimeStore(dir);
  assert.equal(new OrderStore(path,undefined,undefined,next).get("o","r")?.state,"live");
  const store=new IdempotencyStore(file,next);
  assert.equal(store.peek("old"),7);
  assert.equal(store.peek("new"),8);
  assert.equal(new OrderStore(path).get("o","r")?.state,"queued");
  next.close();
});

test("same relay ID dispatches once across concurrent calls and replays cached replies",async t=>{
  const dir=sandbox(t),db=new RuntimeStore(dir),id=db.enqueue(msg);
  const work=async()=>({output:{count:++count}});
  let count=0;
  await Promise.all([db.dispatch(id,work),db.dispatch(id,work)]);
  assert.throws(()=>db.enqueue({...msg,args:{id:"other"}}),/Conflicting/);
  db.close();
  const fresh=new RuntimeStore(dir);
  assert.deepEqual(await fresh.dispatch(fresh.enqueue(msg),work),{output:{count:1}});
  fresh.complete(id);
  assert.equal(fresh.pending().length,0);
  assert.notEqual(fresh.enqueue({...msg,run_id:"two"}),id);
  fresh.close();
});

test("SIGKILL after external refund, then recover through relay without a second debit",t=>{
  const dir=sandbox(t);
  // The separate provider file models a service that honors idempotency keys.
  const code=`
    import {RuntimeStore} from "./dist/storage.js";
    import {IdempotencyStore} from "./dist/idempotency.js";
    import {handleWorkflow} from "./dist/workflow/build.js";
    import {runRelayLoop} from "./dist/relay/relayLoop.js";
    import {readFileSync,writeFileSync,existsSync} from "node:fs";
    const [dir,mode]=process.argv.slice(1);
    const db=new RuntimeStore(dir),store=new IdempotencyStore(dir+"/legacy.json",db);
    const provider=dir+"/provider.json", controller=new AbortController();
    const msg=${JSON.stringify(msg)};
    const owner={run_id:"one",product_id:"p",world:{appToken:"test"}};
    const plan={version:"v1",routes:[{event:"case",lookup:"read",rules:[{action:"refund",deferred:false,priority:1}]}]};
    const component=async(_,name,args)=>{
      if(name==="read"){
        if(mode!=="kill")throw Error("must reuse saved decision");
        return {id:"t"};
      }
      if(name!=="refund" || !args.idempotency_key)throw Error("unexpected operation");
      const state=existsSync(provider)?JSON.parse(readFileSync(provider)):{};
      state[args.idempotency_key]??={debit:100};
      writeFileSync(provider,JSON.stringify(state));
      if(mode==="kill")process.kill(process.pid,"SIGKILL");
      return {ok:true};
    };
    const connection={
      inboxNext:async()=>{if(mode!=="kill")throw Error("missing backlog");return msg},
      ack:async()=>{if(db.pending().length!==1)process.exit(11)},
      reply:async(id,payload)=>{if(payload.output?.status!=="handled")process.exit(12);controller.abort()},
      close:async()=>{}
    };
    await runRelayLoop(connection,async(_,args)=>({output:await handleWorkflow(owner,plan,"case",{id:args.id},store,component)}),
      {store:db,recover:true,signal:controller.signal,onError:()=>process.exit(13)});
    if(db.pending().length)process.exit(14);
    db.close();
  `;
  const run=(mode:string)=>spawnSync(process.execPath,["--input-type=module","-e",code,dir,mode],{timeout:10000,encoding:"utf8"});
  const died=run("kill");
  assert.equal(died.signal,"SIGKILL",died.stderr);
  const restarted=run("resume");
  assert.equal(restarted.status,0,restarted.stderr);
  assert.deepEqual(Object.values(JSON.parse(readFileSync(join(dir,"provider.json"),"utf8"))),[{debit:100}]);
});

test("shift receipt captures the release that ran even while order metadata lags",async t=>{
  const dir=sandbox(t),path=join(dir,"shift","v2.mjs");
  mkdirSync(join(dir,"shift"));
  const code='export function start(){return {deliver:async()=>({status:"handled",summary:"v2"})}}';
  writeFileSync(path,code);
  writeFileSync(path+".ready",createHash("sha256").update(code).digest("hex"));
  const owner={run_id:"rollout",product_id:"shop",workflow:{version:"v2",routes:[]},world:{appToken:"test"}} as unknown as OrderRecord;
  await restoreShift(owner,dir);
  owner.workflow!.version="v1";
  const result=await shiftDelivery(owner,"ticket",{},"now","x");
  assert.equal(result.served_by_version,"shop@v2");
});

test("approval requires configured actor, subject, amount, channel and agreeing readback after restart",t=>{
  const dir=sandbox(t),first=new RuntimeStore(dir),roles={finance:["reviewer"]};
  const guard=new ApprovalGuard(first,"one",roles);
  const claim={subject:"invoice-1",amount:2001,channel:"finance"};
  const event={approval_id:"a",by:"reviewer",subject:claim.subject,amount:claim.amount,decision:"approved"};
  const readback={...claim,status:"approved"};
  guard.register("a",claim);
  assert.equal(guard.verify("a",readback).status,"pending");
  for(const patch of [{by:"someone"},{amount:2000},{subject:"invoice-2"},{approval_id:"b"}])
    assert.throws(()=>guard.record({...event,...patch}));
  guard.record(event);
  guard.record(event);
  assert.throws(()=>guard.record({...event,decision:"rejected"}));
  assert.throws(()=>guard.verify("a",{...readback,channel:"wrong"}));
  first.close();
  const db=new RuntimeStore(dir);
  assert.equal(new ApprovalGuard(db,"one",roles).verify("a",readback).status,"approved");
  assert.throws(()=>new ApprovalGuard(db,"one",{}).verify("a",readback));
  assert.throws(()=>new ApprovalGuard(db,"two",roles).verify("a",readback));
  db.close();
});

test("failed replies retry the saved payload and exhaust into quarantine",async t=>{
  const db=new RuntimeStore(sandbox(t)),id=db.enqueue(msg);
  const p=await db.dispatch(id,async()=>({output:{ok:true}}));
  db.defer(id,1000);
  assert.deepEqual(db.due(2999),[]);
  assert.deepEqual(db.due(3000),[msg]);
  assert.deepEqual(await db.dispatch(id,async()=>assert.fail("double effect")),p);
  for(let i=0;i<7;i++)db.defer(id);
  assert.deepEqual(db.pending(),[]);
  assert.deepEqual(db.due(Date.now()+1000000),[]);
  db.close();
});

test("poller hands a dead connection back to the supervisor",async()=>{
  await assert.rejects(runRelayLoop({
    async inboxNext(){throw Error("unavailable")},
    async ack(){},async reply(){},async close(){}
  },async()=>({output:{}}),{reconnectAfter:1}),/unavailable/);
});

test("conflicting message never reaches the ack or the dispatcher",async t=>{
  const db=new RuntimeStore(sandbox(t)),controller=new AbortController();
  db.enqueue(msg);
  let calls=0;
  await runRelayLoop({
    async inboxNext(){controller.abort();return {...msg,args:{id:"x"}}},
    async ack(){calls++},async reply(){calls++},async close(){}
  },async()=>{calls++;return {output:{}}},{store:db,signal:controller.signal});
  assert.equal(calls,0);
  db.close();
});

test("reconciliation links secondary refunds without hiding a missed callback",t=>{
  const dir=sandbox(t);
  mkdirSync(join(dir,"shift"));
  writeFileSync(join(dir,"shift/desk.json"),JSON.stringify({tickets:{}}));
  writeFileSync(join(dir,"shift/events.jsonl"),[
    {kind:"delivery",p:{ticket_id:"t"}},
    {kind:"callback",type:"refund.settled",b:{status:"settled",refund_id:"r"}},
    {kind:"callback-unmatched",rid:"r"}
  ].map(x=>JSON.stringify(x)).join("\n"));
  writeFileSync(join(dir,"shift/secondary.jsonl"),JSON.stringify({name:"payments_refund",response:{refund_id:"r"}}));
  const report=reconcile(dir);
  assert.deepEqual(report.missingTickets,["t"]);
  assert.deepEqual(report.unknownSettlements,[]);
  assert.deepEqual(report.unmatchedCallbacks,["r"]);
});

test("wrong actor is clarified only on the registered channel and never approves",async t=>{
  const dir=sandbox(t), db=new RuntimeStore(dir),roles={shipping:["lead"]};
  const guard=new ApprovalGuard(db,"run",roles);
  const expected={subject:"order",channel:"shipping",amount:500};
  guard.register("a",expected);
  const event={approval_id:"a",subject:"order",amount:500,channel:"other",decision:"approved",by:"clerk"};
  const posts:string[]=[];
  const post=async(channel:string,id:string)=>{posts.push(channel+"/"+id)};
  assert.equal(await guard.clarifyActor({...event,amount:501},post),false);
  await assert.rejects(guard.clarifyActor(event,async()=>{throw Error("offline")}));
  assert.equal(await guard.clarifyActor(event,post),true);
  db.close();
  const recovered=new RuntimeStore(dir);
  const g=new ApprovalGuard(recovered,"run",roles);
  assert.equal(await g.clarifyActor(event,post),true);
  assert.deepEqual(posts,["shipping/a"]);
  assert.equal(g.verify("a",{...expected,status:"approved"}).status,"pending");
  g.record({...event,by:"lead"});
  assert.equal(g.verify("a",{...expected,status:"approved",by:"lead"}).status,"approved");
  recovered.close();
});

test("reviewed shift rejects an altered request, reused volume or replacement candidate",async t=>{
  const {approvedShift}=await import("./workflow/shiftPlan.js");
  const dir=sandbox(t), db=new RuntimeStore(dir);
  const entry={request:"Reviewed",sha256:"a".repeat(64)};
  writeFileSync(join(dir,"plan.json"),JSON.stringify({client:"shop",v1:entry,v2:entry}));
  const order={order_id:"1",product_id:"p",run_id:"run",kind:"new_product",
    client_name:"shop",request_text:entry.request} as OrderRecord;
  assert.throws(()=>approvedShift(dir,{...order,request_text:"Other"},db));
  assert.equal(approvedShift(dir,order,db),entry.sha256);
  assert.throws(()=>approvedShift(dir,{...order,run_id:"new"},db));
  const change={...order,kind:"change" as const,order_id:"2"};
  assert.equal(approvedShift(dir,change,db),entry.sha256);
  assert.throws(()=>approvedShift(dir,{...change,order_id:"3"},db));
  db.close();
});

test("reviewed client interviews use fresh staff evidence and resume without repeating questions",async t=>{
  const {confirmShiftPolicy}=await import("./workflow/shiftInterview.js");
  const dir=sandbox(t), db=new RuntimeStore(dir);
  const world={mcpUrl:"http://localhost",factoryToken:"practice"};
  const view=async()=>({personas:[{personId:"lead",role:"manager"}],requestText:"test"});
  let calls=0;
  const ask=async()=>{calls++;return "Escalate to operations"};
  const save=(term:string)=>writeFileSync(join(dir,"interviews.json"),JSON.stringify([
    {person:"lead",question:"Where should incidents go?",required:[term]}]));
  save("operations");
  await confirmShiftPolicy(dir,world,db,view,ask);
  await confirmShiftPolicy(dir,world,db,view,ask);
  save("finance");
  await assert.rejects(confirmShiftPolicy(dir,world,db,view,ask),/evidence/);
  assert.equal(calls,1);
  db.close();
});
