import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {start,test} from "./candidate.mjs";

const checks=await test();
assert.deepEqual(checks.filter(c=>!c.pass),[]);
const dir=mkdtempSync(join(tmpdir(),"desk-"));
const messages={
  named:"One meal (the lentil stew) is missing.",
  ambiguous:"One meal (not the lentil stew) was missing.",
  safety:"I had an allergic reaction and a meal was missing.",
  office:"Please cancel my subscription."
};
const calls=[];
const call=async(name,args)=>{
  calls.push({name,args});
  const response={
    helpdesk_get_ticket:{text:messages[args.ticket_id]},
    orders_get:{customer:args.order_id==="office"?"office-example":"individual",subscription_id:"s",
      lines:[{item:"lentil stew",price:"9.50"},{item:"meal",price:"11.00"}]},
    orders_get_subscription:{delivery_day:"thu"},
    payments_get:{remaining:2050},
    payments_refund:{refund_id:"r"},
    teamchat_request_approval:{approval_id:"a"},
    teamchat_get_approval:{status:"pending"}
  }[name]??{};
  return {ok:true,data:{status:"ok",response}};
};
try{
  const desk=start({dir,run:"practice",version:"v2",log:()=>{},call});
  for(const id of [...Object.keys(messages),"named","safety"]){
    await desk.deliver("ticket.created",{ticket_id:id,order_id:id},"2026-03-09T10:00:00Z",id);
  }
  const by=name=>calls.filter(c=>c.name===name).map(c=>c.args);
  assert.deepEqual(by("payments_refund").map(a=>[a.order_id,a.amount]),[["named",950]]);
  assert.equal(by("payments_issue_credit").length,0);
  assert.deepEqual(by("teamchat_post").map(a=>a.channel),["accounts"]);
  assert.equal(by("subscription_cancel").length,0);
  assert.equal(by("teamchat_request_approval").length,1);
  assert.ok(by("helpdesk_set_status").some(a=>a.ticket_id==="ambiguous" && a.status==="pending"));
  console.log("PASS",checks.length,"policy checks and named meal, ambiguity, allergy, office hold and duplicates");
}finally{
  rmSync(dir,{recursive:true,force:true});
}
