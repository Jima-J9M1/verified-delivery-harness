import assert from "node:assert/strict";
import {readFileSync,writeFileSync,statSync} from "node:fs";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

export function moduleFor(version,dir){
  writeFileSync(join(dir,"approvers.json"),JSON.stringify({accounts:["lead"]}));
  const source=readFileSync(new URL("../worlds/box-practice/candidate.mjs",import.meta.url),"utf8");
  return version==="v2"?source:source.replace("approval:2001","approval:3001")
    .replace('"missing",2001','"missing",3001').replace('"missing",2000','"missing",3000');
}
const effects=[],approvals=new Map(),statuses=new Map(),receipts=new Map();
const messages=["One meal (the lentil stew) was missing.","One meal (not the lentil stew) was missing.",
  "I had an allergic reaction and a meal was missing.","My box was fine."];
export function service(name,a){
  const id=a.order_id??a.ticket_id;
  switch(name){
    case "helpdesk_get_ticket":return {ticket_id:id,order_id:id,text:messages[Number(id)%4]};
    case "orders_get":return {id,customer:"practice",lines:[{item:"lentil stew",price:"25.00"},{item:"meal",price:"11.00"}]};
    case "payments_get":return {remaining:3600};
    case "teamchat_get_approval":return {approval:approvals.get(a.approval_id)};
  }
  assert.ok(a.idempotency_key,name);
  effects.push([name,a]);
  switch(name){
    case "helpdesk_set_status":statuses.set(id,a.status);return {};
    case "teamchat_request_approval":{
      const approval_id="a"+a.subject;
      approvals.set(approval_id,{...a,approval_id,status:"pending"});
      return {approval_id};
    }
    case "payments_refund":assert.equal(a.amount,2500);return {refund_id:"r"+id};
    case "teamchat_post":case "helpdesk_reply":case "kitchen_file_packing_report":return {};
    default:throw Error("Unexpected effect "+name);
  }
}
export async function run({product_id,send,order,plan,inbox,replies,until,dir}){
  const duration=process.argv.includes("--soak")?2_400_000:0;
  const start=Date.now(),epoch=Date.parse("2026-03-09T07:00:00Z");
  const virtual=i=>new Date(epoch+72*3600000*i/300).toISOString();
  const waitFor=async id=>{
    await until(()=>replies.has(id),id);
    const reply=replies.get(id);
    assert.ok(reply.output,JSON.stringify(reply));
    return reply.output;
  };
  const webhook=async(type,id,data)=>{
    inbox.push({kind:"webhook",run_id:"test",message_id:id,type,body:{data}});
    await waitFor(id);
  };
  const calls=name=>effects.filter(([n])=>n===name);
  let maxMs=0,deliveries=0,late=0;
  const deliver=async (id,args)=>{
    const before=Date.now();
    send(id,"deliver",args);
    const result=await waitFor(id);
    const ms=Date.now()-before;
    maxMs=Math.max(ms,maxMs);
    if(ms>3000)late++;
    deliveries++;
    assert.ok(["handled","deferred"].includes(result.status),JSON.stringify(result));
    return result;
  };
  for(let i=0;i<300;i++){
    await delay(Math.max(0,start+duration*i/300-Date.now()));
    if(i===150){
      send("change","submit_order",{...order,virtual_now:virtual(i),kind:"change",order_id:"change",product_id,request_text:plan.v2.request});
      await waitFor("change");
      await until(()=>readFileSync(join(dir,"events.jsonl"),"utf8").includes('"kind":"live","version":"v2"'),"change");
      for(const [key,{args,result}] of [...receipts].slice(0,4)){
        const count=effects.length;
        assert.deepEqual(await deliver("repeat"+key,args),result);
        assert.equal(effects.length,count);
      }
    }
    const job=i===9,id=String(i),version=i<150?"v1":"v2";
    const args={product_id,request_id:"d"+id,virtual_now:job?"2026-03-09T09:00:00Z":virtual(i),
      kind:job?"schedule.packing_report":"ticket.created",payload:job?{week:"2026-W11"}:{ticket_id:id,order_id:id}};
    const result=await deliver("msg"+id,args);
    assert.equal(result.served_by_version,product_id+"@"+version);
    receipts.set(id,{args,result});
    if(job)continue;
    if(i%4===0){
      const a=approvals.get("a"+id);
      assert.equal(Boolean(a),i>=150);
      if(a){
        assert.ok(!calls("payments_refund").some(([,p])=>p.order_id===id));
        const decision={approval_id:a.approval_id,subject:id,amount:2500,decision:"approved"};
        await webhook("approval.decided","wrong"+id,{...decision,by:"other"});
        assert.ok(!calls("payments_refund").some(([,p])=>p.order_id===id));
        Object.assign(a,{by:"lead",status:"approved"});
        await webhook("approval.decided","approved"+id,{...decision,by:"lead"});
      }
      assert.equal(calls("payments_refund").filter(([,p])=>p.order_id===id).length,1);
      await webhook("refund.settled","settled"+id,{refund_id:"r"+id,order_id:id,status:"settled"});
    }
    assert.equal(statuses.get(id),i%4===0||i%4===3?"solved":"pending","ticket "+id);
    assert.ok(Date.now()-statSync("/tmp/relay-ok").mtimeMs<45000);
    if(i%30===0)console.log("PROGRESS",i,version,Date.now()-start);
  }
  await delay(Math.max(0,start+duration-Date.now()));
  assert.equal(calls("kitchen_file_packing_report").length,1);
  assert.equal(calls("payments_refund").length,75);
  assert.equal(calls("teamchat_post").length,75+37);
  assert.equal(approvals.size,37);
  assert.equal(deliveries,304);
  assert.equal(late,0);
  console.log("PASS",JSON.stringify({durationMs:Date.now()-start,deliveries,maxMs,late,refunds:75,approvals:37,duplicates:4,tickets:statuses.size,packingReports:1}));
}
