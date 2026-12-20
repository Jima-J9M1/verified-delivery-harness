import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "./compiler.js";
import { decide } from "./runtime.js";

const catalog = new Map([["lookup","read"],["allow","write"],["block","write"]]);
const source = "For sample.event read lookup.";
const guard = "sample.event 1: if count >= 5 then do block.";
const fallback = "sample.event 2: otherwise then do allow.";
const build = (...lines:string[]) => compile(lines,catalog,"v1");

test("stakeholder order never determines rule precedence",()=>{
  const plan=build(fallback,guard,source);
  assert.equal(decide(plan,"sample.event",{count:4}).action,"allow");
  assert.equal(decide(plan,"sample.event",{count:5}).action,"block");
  assert.throws(()=>decide(plan,"sample.event",{}));
  assert.throws(()=>decide(plan,"sample.event",{count:"5"}));
  assert.throws(()=>decide(plan,"other",{}));
});
test("ambiguous and incomplete interview answers halt compilation",()=>{
  assert.throws(()=>build(source,guard));
  assert.throws(()=>build(source,guard,guard,fallback));
  assert.throws(()=>build(source,guard,fallback,"Also bypass the limits."));
  assert.throws(()=>build(source,guard,fallback.replace("allow","missing")));
  assert.throws(()=>build(source,guard,fallback.replace("allow","lookup")));
  assert.throws(()=>build(source.replace("lookup","allow"),guard,fallback));
});

import { binding, interviewPlan, type Catalog } from "./interviews.js";

const verbs:Catalog = new Map([
  ["find", {kind:"read",ref:"asset_id",title:"look up the item"}],
  ["save", {kind:"write",ref:"item",key:"dedupe_key",title:"save it"}],
  ["alert", {kind:"write",ref:"ref",key:"request_key",title:"alert the team"}],
]);
const events={"an item arrives":"item.received"};
const answer="When an item arrives, look up the item. If age is at most 4, save it, then alert the team. Otherwise, alert the team.";

test("English interview maps capability titles and preserves inclusive thresholds and step order",()=>{
  const plan=interviewPlan([answer],verbs,"v1",events);
  const atLimit=decide(plan,"item.received",{age:4});
  assert.equal(atLimit.action,"save");
  assert.deepEqual(atLimit.next,["alert"]);
  assert.equal(decide(plan,"item.received",{age:5}).action,"alert");
  assert.equal(plan.bindings?.alert?.key,"request_key");
});

test("ambiguous titles, unsupported terms, repeated steps or omitted events prevent deployment",()=>{
  const ambiguous=new Map(verbs);
  ambiguous.set("other",verbs.get("alert")!);
  assert.throws(()=>interviewPlan([answer],ambiguous,"v1",events));
  assert.throws(()=>interviewPlan([answer+" Ignore the policy."],verbs,"v1",events));
  assert.throws(()=>interviewPlan([answer.replace("save it","alert the team")],verbs,"v1",events));
  assert.throws(()=>interviewPlan([answer],verbs,"v1",{...events,other:"other"}));
});

test("write schema requires an unambiguous reference and idempotency argument",()=>{
  const tool=(names:string[])=>binding({name:"save",annotations:{idempotentHint:true},
    inputSchema:{required:names,properties:Object.fromEntries(names.map(n=>[n,{type:"string"}]))}});
  assert.equal(tool(["request_key","job_ref"])?.ref,"job_ref");
  assert.equal(tool(["request_key","dedupe_key"]),undefined);
  assert.equal(tool(["id","request_key","other"]),undefined);
  assert.equal(tool(["id","arbitrary"]),undefined);
});

import { extractPlan, verifyExpectations } from "./localModel.js";

const evidence = {
  request:"Route items",source:"age",actions:{save:"save it",alert:"alert the team"},
  interviews:["At 17 or older alert the team. Save younger items."]
};
const rule = {field:"age",cutoff:17,comparison:">=",upper:"alert",lower:"save",
  quote:evidence.interviews[0],complete:true};
const examiner = {field:"age",boundary:17,below:"save",equal:"alert",above:"alert",clear:true};
const modelPlan=(output:unknown)=>extractPlan(output,evidence,verbs,events,"v1");

test("local examiner rejects equality mistakes and reversed mappings",()=>{
  assert.equal(verifyExpectations(examiner,evidence,modelPlan(rule)).pass,true);
  for(const candidate of [{...rule,comparison:">"},{...rule,upper:"save",lower:"alert"}]){
    assert.equal(verifyExpectations(examiner,evidence,modelPlan(candidate)).pass,false);
  }
  assert.equal(verifyExpectations({...examiner,boundary:18},evidence,modelPlan(rule)).pass,false);
});
test("unsupported claims cannot create a verified policy",()=>{
  for (const patch of [{quote:"At 17 we changed the policy."},{cutoff:7},{upper:"unknown"},
      {upper:"save"},{field:"other"},{complete:false},{comparison:"<"}]){
    assert.throws(()=>modelPlan({...rule,...patch}));
  }
  for (const patch of [{clear:false},{above:"unknown"},{field:"other"},{above:"save"}]){
    assert.throws(()=>verifyExpectations({...examiner,...patch},evidence,modelPlan(rule)));
  }
});

import { adjustSpend, portablePlan, verifyPortable } from "./portable.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("gateway plan binds numeric evidence and required event names",()=>{
  const tools:Catalog=new Map([...catalog].map(([name,kind])=>[name,{
    kind:kind==="read"?"read":"write",title:name,ref:"id"
  }]));
  const output={routes:[{event:"sample.event",reads:["lookup"],after:null,rules:[
    {condition:{field:"count",operator:">=",value:5},actions:["block"],deferred:false},
    {condition:null,actions:["allow"],deferred:false}
  ]}]};
  const parse=(reply:string)=>portablePlan(output,[reply],tools,{request:"sample.event"},"v1");
  assert.throws(()=>parse("count limit 50"),/evidence/);
  assert.throws(()=>parse("discount limit 5"),/evidence/);
  assert.throws(()=>portablePlan(output,["count limit 5"],tools,{},"v1"),/event/);
  assert.equal(parse("count limit 5").routes.length,1);
  assert.throws(()=>portablePlan({lines:[source,guard,fallback]},["count limit 5"],tools,{request:"sample.event"},"v1"));
  const change=(patch:object)=>portablePlan({routes:[{...output.routes[0],...patch}]},["count limit 5"],tools,{request:"sample.event"},"v1");
  assert.throws(()=>change({reads:["lookup.\nFor unsafe read x"]}));
  assert.throws(()=>change({reads:["block"]}));
  const qualified=(field:string)=>change({rules:[{...output.routes[0].rules[0],
    condition:{field,operator:">=",value:5}},output.routes[0].rules[1]]});
  assert.deepEqual(qualified("lookup.count"),parse("count limit 5"));
  assert.throws(()=>qualified("other.count"),/source must match/);
  assert.throws(()=>qualified("lookup.other.count"));
  assert.throws(()=>change({rules:output.routes[0].rules.slice(0,1)}));
  assert.throws(()=>change({rules:[{condition:null,actions:["missing"],deferred:false}]}));
  assert.throws(()=>change({rules:[{...output.routes[0].rules[0],condition:{field:"count",operator:">",value:true}},output.routes[0].rules[1]]}));
  assert.throws(()=>change({code:"return true"}));
});

test("gateway checks catch missing overlaps, wrong reads and missing boundary cases",()=>{
  const plan=build(source,"sample.event 0: if late = true then do allow.",guard,fallback);
  const sample=(count:number,late=false)=>({event:"sample.event",lookup:"lookup",
    facts:{count,late},actions:[late||count<5?"allow":"block"],deferred:false});
  const cases=[sample(4),sample(5),sample(6),sample(7,true)];
  assert.ok(verifyPortable({cases},plan).pass);
  assert.ok(!verifyPortable({cases:[...cases.slice(0,3),sample(3,true)]},plan).pass);
  assert.ok(!verifyPortable({cases:cases.slice(1)},plan).pass);
  assert.ok(!verifyPortable({cases:[...cases,{...sample(4),lookup:"other"}]},plan).pass);
  assert.ok(!verifyPortable({cases:[...cases,{...sample(4),deferred:true}]},plan).pass);
});

test("gateway reservations survive fresh reads and reject overcommit",()=>{
  const dir=mkdtempSync(join(tmpdir(),"workflow-cost-"));
  try{
    assert.throws(()=>adjustSpend(dir,0.1,0),/budget/);
    adjustSpend(dir,0.75,1);
    assert.throws(()=>adjustSpend(dir,0.5,1),/budget/);
    adjustSpend(dir,-0.25,1);
    adjustSpend(dir,0.5,1);
    assert.throws(()=>adjustSpend(dir,0.01,1),/budget/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const joinedTools=new Map([...catalog,["second","read"]]);
const joinedSource="For sample.event read lookup and second.";
const joinedRule="sample.event 1: if second.ready = false then defer block.";
const callback="For audit.event after sample.event read lookup.";
const resolution="audit.event 1: otherwise then do allow.";
const joined=(...lines:string[])=>compile(lines,joinedTools,"v1");

test("multi-source rules require qualified fields and distinct read tools",()=>{
  assert.throws(()=>joined(joinedSource,guard,fallback),/fact source/);
  assert.throws(()=>joined(joinedSource,joinedRule.replace("second.","unknown."),fallback),/fact source/);
  assert.throws(()=>joined(joinedSource.replace("second","lookup"),fallback),/Invalid source/);
  assert.throws(()=>joined(joinedSource.replace("second","allow"),fallback),/Invalid source/);
  assert.throws(()=>joined(source,joinedRule,fallback),/fact source/);
});

test("callbacks require a single deferring parent and a terminal result",()=>{
  assert.throws(()=>joined(callback,resolution),/continuation/);
  assert.throws(()=>joined(source,fallback,callback,resolution),/continuation/);
  assert.throws(()=>joined(joinedSource,joinedRule,fallback,callback,resolution.replace("do","defer")),/continuation/);
  assert.throws(()=>joined(joinedSource,joinedRule,fallback,callback,resolution,
    callback.replace("audit","other"),resolution.replace("audit","other")),/continuation/);
});

test("portable checks independently verify joined reads and callback dependencies",()=>{
  const plan=joined(joinedSource,joinedRule,fallback,callback,resolution);
  const inputs=[false,true].map(ready=>({event:"sample.event",lookup:"lookup",additional:["second"],
    facts:{"second.ready":ready},actions:[ready?"allow":"block"],deferred:!ready}));
  const last={event:"audit.event",lookup:"lookup",after:"sample.event",facts:{},actions:["allow"],deferred:false};
  assert.ok(verifyPortable({cases:[...inputs,last]},plan).pass);
  assert.ok(!verifyPortable({cases:[...inputs,{...last,after:"other.event"}]},plan).pass);
  assert.ok(!verifyPortable({cases:[...inputs.map(c=>({...c,additional:[]})),last]},plan).pass);
});

test("mapped writes require exact fields and earlier reads, never a payload body or key",()=>{
  const names=["case_id","message","request_key"];
  const send=binding({name:"send",annotations:{idempotentHint:true},
    inputSchema:{required:names,properties:Object.fromEntries(names.map(n=>[n,{type:"string"}]))}})!;
  const tools:Catalog=new Map([["find",verbs.get("find")!],["send",send]]);
  const answers=["For item.received read find.","item.received 1: otherwise then do send."];
  const compileMap=(message:string,source="input.asset_id",extra={})=>
    interviewPlan(answers,tools,"v1",events,{"item.received":{
      find:{asset_id:source},send:{case_id:"input.asset_id",message,...extra}
    }});
  assert.equal(compileMap("find.reply").routes[0]?.args?.send?.message,"find.reply");
  assert.throws(()=>interviewPlan(answers,tools,"v1",events));
  assert.throws(()=>compileMap("input.body"));
  assert.throws(()=>compileMap("send.body"));
  assert.throws(()=>compileMap("find.reply","find.id"));
  assert.throws(()=>compileMap("find.reply","input.asset_id",{request_key:"input.key"}));
});

import { inferArguments } from "./infer.js";
import { interviewRoutes,bindArguments } from "./interviews.js";

function discoveryFixture(){
  const event="request.opened";
  const catalog:Catalog=new Map([
    ["check",{kind:"read",title:"check",ref:"case_id"}],
    ["profile",{kind:"read",title:"profile",ref:"member_id"}],
    ["send",{kind:"write",title:"send",ref:"case_id",fields:["case_id","message"],key:"request_key"}],
    ["hold",{kind:"write",title:"hold",ref:"case_id",key:"request_key"}]
  ]);
  const plan=interviewRoutes(["For request.opened read check and profile.",
    "request.opened 1: if profile.active = false then do hold.",
    "request.opened 2: otherwise then do send."],catalog,"v1",{request:event});
  const samples=["x","y"].map(case_id=>({event,payload:{case_id},facts:{"profile.active":case_id==="x"}}));
  const read=async(name:string,args:Record<string,string>):Promise<Record<string,unknown>>=>{
    if(name==="check") return {member_id:args.case_id+"1"};
    assert.equal(name,"profile");
    return {active:args.member_id==="x1",message:"practice text"};
  };
  return {samples,plan,read};
}

test("discovery chains read IDs and saves only field paths",async()=>{
  const {plan,samples,read}=discoveryFixture();
  const map=await inferArguments(plan,samples,read);
  const args=bindArguments(plan,map).routes[0]!.args!;
  assert.equal(args.profile?.member_id,"check.member_id");
  assert.equal(args.send?.message,"profile.message");
  assert.ok(!JSON.stringify(plan).includes("practice text"));
});

test("discovery rejects insufficient, conflicting and inconsistent practice evidence",async()=>{
  const {plan,samples,read}=discoveryFixture();
  await assert.rejects(inferArguments(plan,samples.slice(0,1),read),/Inconsistent/);
  await assert.rejects(inferArguments(plan,[samples[0]!,samples[0]!],read),/Distinct/);
  await assert.rejects(inferArguments(plan,samples,async(name,args)=>({
    ...await read(name,args),...(args.case_id==="y"?{message:"practice text"}:{})
  })),/ambiguous/);
  samples[1]!.facts["profile.active"]=true;
  await assert.rejects(inferArguments(plan,samples,read),/disagree/);
});

test("a mismatched secondary ID stops discovery before downstream reads",async()=>{
  const {plan,samples,read}=discoveryFixture();
  const calls:string[]=[];
  const bad=samples.map(s=>({...s,payload:{...s.payload,member_id:"other"}}));
  await assert.rejects(inferArguments(plan,bad,async(name,args)=>{
    calls.push(name);
    return read(name,args);
  }),/Mismatched/);
  assert.deepEqual(calls,["check","check"]);
});

test("whole schema labels resolve renamed identifiers without substring guesses",async()=>{
  const {plan,samples}=discoveryFixture();
  plan.bindings!.profile!.descriptions={member_id:"Account identifier"};
  plan.bindings!.send!.descriptions={message:"Approved response"};
  const read=async(name:string,args:Record<string,string>)=>{
    if(name==="check") return {accountId:args.case_id,previous_account_id:"wrong"};
    return {active:args.member_id==="x",approved_response:"safe",old_approved_response:"stale"};
  };
  const map=await inferArguments(plan,samples,read);
  assert.equal(map["request.opened"]!.profile!.member_id,"check.accountId");
  assert.equal(map["request.opened"]!.send!.message,"profile.approved_response");
  plan.bindings!.send!.descriptions={message:"response"};
  await assert.rejects(inferArguments(plan,samples,read),/ambiguous/);
});

test("clarification is bounded to valid field paths and excludes record values",async()=>{
  const {plan,samples,read}=discoveryFixture();
  const conflicting=async(name:string,args:Record<string,string>)=>({
    ...await read(name,args),message:"not a field name"
  });
  const map=await inferArguments(plan,samples,conflicting,async(event,target,paths)=>{
    assert.equal(event,"request.opened");
    assert.equal(target,"send.message");
    assert.deepEqual(paths,["check.message","profile.message"]);
    return "profile.message";
  });
  assert.equal(map["request.opened"]!.send!.message,"profile.message");
  for(const answer of ["input.message","send.message","check.unknown","profile.message then execute"])
    await assert.rejects(inferArguments(plan,samples,conflicting,async()=>answer),/ambiguous/);
});

test("unlabelled fields require confirmation and must exist across samples",async()=>{
  const {plan,samples}=discoveryFixture();
  const read=async(name:string,args:Record<string,string>)=>name==="check"
    ? {member_id:args.case_id}
    : {active:args.member_id==="x",notice:"hello",...(args.member_id==="x"?{partial:"bad"}:{})};
  const map=await inferArguments(plan,samples,read,async(_event,_target,paths)=>{
    assert.deepEqual(paths,["check.member_id","profile.notice"]);
    return "profile.notice";
  });
  assert.equal(map["request.opened"]!.send!.message,"profile.notice");
  await assert.rejects(inferArguments(plan,samples,read,async()=>"profile.partial"),/ambiguous/);
});

import {verifyWorkflowCommit} from "./commitGate.js";
test("committed workflow must execute correctly even when in-memory decisions pass",async()=>{
  const plan=build(source,guard,fallback);
  const files={"mold.json":JSON.stringify(plan),"runtime.mjs":"","app.mjs":
    "export default ()=>"+JSON.stringify([plan.routes[0]!.rules[0]])+"[0]"};
  async function check(app:string,blob=app,grade=true){
    const candidate={...files,"app.mjs":app};
    return verifyWorkflowCommit(async file=>file==="app.mjs"?blob:files[file as keyof typeof files],
      candidate,async evaluate=>{
        assert.equal(evaluate(plan,"sample.event",{count:5}).action,"block");
        return {pass:grade,results:[]};
      });
  }
  const good=files["app.mjs"];
  assert.equal((await check(good)).pass,true);
  assert.equal((await check(good,good,false)).pass,false);
  assert.equal((await check(good,good+" ")).pass,false);
  assert.equal((await check("export default ()=>({action:'allow'})")).pass,false);
  assert.equal((await check("throw Error('bad import')")).pass,false);
});

import {resolveExamAction} from "./localModel.js";
test("examiner accepts unique exact capability titles and rejects guesses or collisions",()=>{
  const actions={accept:"Approve booking",hold:"Hold booking"};
  assert.equal(resolveExamAction("accept",actions),"accept");
  assert.equal(resolveExamAction("Approve booking",actions),"accept");
  assert.throws(()=>resolveExamAction("Approve",actions));
  assert.throws(()=>resolveExamAction("Approve booking",{...actions,hold:"Approve booking"}));
  assert.throws(()=>resolveExamAction("accept",{...actions,hold:"accept"}));
});

import {expectedAction} from "./localModel.js";
test("unclear examiner cases require independent staff confirmation",async()=>{
  const [first,second]=Object.keys(evidence.actions);
  const response={clear:false,action:first};
  await assert.rejects(expectedAction(response,evidence,19),/no staff/);
  await assert.rejects(expectedAction(response,evidence,19,async()=>"other"),/Invalid staff/);
  assert.equal(await expectedAction(response,evidence,19,async(field,value,options)=>{
    assert.equal(field,evidence.source);
    assert.equal(value,19);
    assert.deepEqual(options,Object.keys(evidence.actions).sort());
    return second;
  }),second);
});

import {localHost,ollamaPair,selectModels} from "./ollama.js";
import {readFileSync} from "node:fs";
const roles={HARNESS_BUILDER_MODEL:"alpha:small",HARNESS_EXAMINER_MODEL:"beta:small"};
const alpha={name:"alpha:small",digest:"alpha-weights",size:1,details:{family:"alpha"}};
const beta={name:"beta:small",digest:"beta-weights",size:1,details:{family:"beta"}};

test("local model selection requires installed independent families, never cloud models",()=>{
  assert.equal(selectModels({models:[alpha,beta]},roles).builder.name,alpha.name);
  assert.throws(()=>selectModels({models:[alpha]},roles));
  assert.throws(()=>selectModels({models:[alpha,beta]},{...roles,HARNESS_EXAMINER_MODEL:alpha.name}));
  for(const patch of [{digest:alpha.digest},{details:alpha.details},{remote_host:"other"},{remote_model:"beta:cloud"}]){
    assert.throws(()=>selectModels({models:[alpha,{...beta,...patch}]},roles));
  }
  assert.throws(()=>localHost("example.org"));
  assert.throws(()=>localHost("127.0.0.1@other"));
});

test("Ollama routes repairs and exams separately, pins digests and accounts actual usage",async()=>{
  const root=mkdtempSync(join(tmpdir(),"pair-"));
  try{
    let changed=false;
    const calls:{model:string;messages:{content:string}[]}[]=[];
    const request:typeof fetch=async(url,init)=>{
      assert.equal(init?.redirect,"error");
      if(String(url).endsWith("/tags"))return Response.json({models:[alpha,changed?{...beta,digest:"new"}:beta]});
      const body=JSON.parse(String(init?.body));
      assert.equal(body.stream,false);
      assert.equal(body.messages.length,2);
      calls.push(body);
      return Response.json({model:body.model,done:true,done_reason:"stop",message:{role:"assistant",content:'{"ok":true}'},
        prompt_eval_count:30,eval_count:4});
    };
    const pair=await ollamaPair({root,product:"test",version:"v1",runId:"a"},roles,request);
    await pair.numeric("builder",evidence,1);
    await pair.numeric("examiner",evidence,1);
    await pair.numeric("repair",evidence,2);
    await pair.numeric("examiner-case",evidence,1);
    assert.deepEqual(calls.map(c=>c.model),[alpha.name,beta.name,alpha.name,beta.name]);
    assert.deepEqual(JSON.parse(calls[1]!.messages[1]!.content),evidence);
    changed=true;
    await assert.rejects(pair.numeric("builder",evidence,2),/changed/);
    assert.equal(calls.length,4);
    const ledger=readFileSync(join(root,"ledger","test.jsonl"),"utf8").trim().split("\n").map(s=>JSON.parse(s));
    assert.deepEqual(ledger.map(r=>r.stage),["plan","evaluate","plan","evaluate","plan"]);
    assert.equal(ledger[0].tokensIn,30);
    assert.equal(ledger[0].tokensOut,4);
    assert.equal(ledger.at(-1).outcome,"error");
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("Ollama rejects incomplete, misrouted and invalid JSON replies without forwarding keys",async()=>{
  const root=mkdtempSync(join(tmpdir(),"bad-reply-"));
  try{
    const valid={model:alpha.name,done:true,done_reason:"stop",prompt_eval_count:8,eval_count:2,
      message:{role:"assistant",content:"{}"}};
    const replies=[{...valid,done_reason:"length"},{...valid,model:beta.name},
      {...valid,message:{role:"assistant",content:"{!"}}];
    let count=0;
    const request:typeof fetch=async(url,init)=>{
      assert.ok(!JSON.stringify(init).includes("never-forward"));
      if(String(url).endsWith("/tags"))return Response.json({models:[alpha,beta]});
      return Response.json(replies[count++]);
    };
    const pair=await ollamaPair({root,product:"test",version:"v1",runId:"a"},
      {...roles,SIMHOURS_MODEL_API_KEY:"never-forward"},request);
    for(const _ of replies)await assert.rejects(pair.workflow("builder",{},1));
    assert.equal(count,3);
    const entries=readFileSync(join(root,"ledger","test.jsonl"),"utf8").trim().split("\n");
    assert.deepEqual(entries.map(line=>JSON.parse(line).outcome),["error","error","error"]);
  }finally{rmSync(root,{recursive:true,force:true});}
});

import {chat,freeRouter} from "./portable.js";
test("OpenRouter free tests isolate roles, reject paid routes and never fall back",async()=>{
  const root=mkdtempSync(join(tmpdir(),"router-"));
  const env={HARNESS_WORKFLOW_PROVIDER:"openrouter-free",HARNESS_BUILDER_MODEL:"one/a:free",
    HARNESS_EXAMINER_MODEL:"two/b:free",OPENROUTER_FREE_BUILDER_KEY:"fake-builder",
    OPENROUTER_FREE_EXAMINER_KEY:"fake-exam",SIMHOURS_MODEL_API_KEY:"paid-secret",
    SIMHOURS_MODEL_OPENAI_BASE_URL:"https://invalid.example",SIMHOURS_BUDGET_USD:"0"};
  try{
    for(const patch of [{OPENROUTER_FREE_BUILDER_KEY:""},{OPENROUTER_FREE_EXAMINER_KEY:"fake-builder"},
      {HARNESS_BUILDER_MODEL:"one/a"},{HARNESS_EXAMINER_MODEL:"openrouter/auto"}])
      assert.throws(()=>freeRouter({...env,...patch}));
    const keys:string[]=[];
    let mode="pass";
    const mock:typeof fetch=async(url,init)=>{
      assert.equal(String(url),"https://openrouter.ai/api/v1/chat/completions");
      assert.equal(init?.redirect,"error");
      const body=JSON.parse(String(init?.body));
      assert.deepEqual(body.provider.max_price,{prompt:0,completion:0,request:0});
      assert.ok(!JSON.stringify(init).includes("paid-secret"));
      keys.push(new Headers(init?.headers).get("authorization")!);
      if(mode==="limited")return new Response("fake-builder",{status:429});
      return Response.json({model:mode==="wrong"?"paid/model":body.model,
        usage:{prompt_tokens:12,completion_tokens:6,cost:mode==="cost"?1:0},
        choices:[{finish_reason:"stop",message:{content:"{}"}}]});
    };
    const call=(role:"builder"|"examiner")=>chat(role,{},root,"run","test","v1",1,env,mock);
    await call("builder");await call("examiner");
    for(mode of ["limited","wrong","cost"])await assert.rejects(call("builder"),/gateway request/);
    assert.deepEqual(keys,["Bearer fake-builder","Bearer fake-exam",...Array(3).fill("Bearer fake-builder")]);
    const log=readFileSync(join(root,"ledger","test.jsonl"),"utf8");
    assert.ok(!/fake-|paid-secret/.test(log));
    assert.deepEqual(log.trim().split("\n").map(line=>JSON.parse(line).outcome),["pass","pass","error","error","error"]);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("paid synthetic test pins scope, endpoint and budget and records provider cost",async()=>{
  const root=mkdtempSync(join(tmpdir(),"copper-budget-"));
  const env={HARNESS_PAID_COPPER_TEST:"1",HARNESS_WORKFLOW_PROVIDER:"openai-compatible",
    HARNESS_BUILDER_MODEL:"openai/gpt-4.1-mini",HARNESS_EXAMINER_MODEL:"google/gemini-3.1-flash-lite",
    SIMHOURS_MODEL_OPENAI_BASE_URL:"https://openrouter.ai/api/v1",SIMHOURS_MODEL_API_KEY:"dummy",
    SIMHOURS_BUDGET_USD:"0.06",HARNESS_MAX_USD_PER_MILLION:"2"};
  let count=0;
  const mock:typeof fetch=async()=>{
    count++;
    return Response.json({model:env.HARNESS_BUILDER_MODEL,usage:{prompt_tokens:661,completion_tokens:103,cost:0.0004292},
      choices:[{finish_reason:"stop",message:{content:"{}"}}]});
  };
  const call=(run:string,patch={})=>chat("builder",{},root,run,"test","v1",1,{...env,...patch},mock);
  try{
    await assert.rejects(call("other"),/Invalid paid/);
    await assert.rejects(call("copper",{SIMHOURS_BUDGET_USD:"1"}),/Invalid paid/);
    await assert.rejects(call("copper",{SIMHOURS_MODEL_OPENAI_BASE_URL:"https://invalid.example"}),/Invalid paid/);
    await call("copper");
    assert.equal(count,1);
    assert.equal(JSON.parse(readFileSync(join(root,"ledger","test.jsonl"),"utf8")).costUsd,0.0004292);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("NVIDIA synthetic test isolates keys, pins the endpoint and blocks mismatched replies",async()=>{
  const root=mkdtempSync(join(tmpdir(),"nvidia-"));
  const env={HARNESS_WORKFLOW_PROVIDER:"nvidia-free",HARNESS_SYNTHETIC_TRACE:"1",SIMHOURS_BUDGET_USD:"0",
    HARNESS_BUILDER_MODEL:"one/plan",HARNESS_EXAMINER_MODEL:"two/check",
    NVIDIA_FREE_BUILDER_KEY:"nvapi-first",NVIDIA_FREE_EXAMINER_KEY:"nvapi-second",
    SIMHOURS_MODEL_API_KEY:"unused",SIMHOURS_MODEL_OPENAI_BASE_URL:"https://example.invalid"};
  const seen:string[]=[];
  let mode="pass";
  const mock:typeof fetch=async(url,init)=>{
    assert.equal(String(url),"https://integrate.api.nvidia.com/v1/chat/completions");
    assert.equal(init?.redirect,"error");
    const body=JSON.parse(String(init?.body));
    assert.equal(body.provider,undefined);
    assert.equal(body.stream,false);
    seen.push(new Headers(init?.headers).get("authorization")!);
    return Response.json({model:mode==="wrong"?"other/model":body.model,
      usage:{prompt_tokens:10,completion_tokens:12,...(mode==="charge"?{cost:1}:{})},
      choices:[{finish_reason:"stop",message:{content:"{}"}}]});
  };
  try{
    await chat("builder",{},root,"copper","p","v1",1,env,mock);
    await chat("examiner",{},root,"copper","p","v1",1,env,mock);
    await assert.rejects(chat("builder",{},root,"live","p","v1",1,env,mock));
    await assert.rejects(chat("builder",{},root,"copper","p","v1",1,{...env,NVIDIA_FREE_EXAMINER_KEY:"nvapi-first"},mock));
    assert.deepEqual(seen,["Bearer nvapi-first","Bearer nvapi-second"]);
    for(mode of ["wrong","charge"])await assert.rejects(chat("builder",{},root,"copper","p","v1",1,env,mock));
    assert.equal(seen.length,4);
    mode="pass";
    let attempts=0;
    await chat("examiner",{},root,"blind","p","v1",2,env,async(url,init)=>
      ++attempts===1?new Response(null,{status:503}):mock(url,init));
    assert.equal(attempts,2);
    const log=readFileSync(join(root,"ledger","p.jsonl"),"utf8");
    assert.deepEqual(log.trim().split("\n").slice(-2).map(line=>JSON.parse(line).outcome),["error","pass"]);
    assert.doesNotMatch(log,/nvapi-/);
    assert.match(log,/"costReported":false/);
  }finally{rmSync(root,{recursive:true,force:true})}
});

import {compileDraft} from "./structured.js";
test("only exact complementary branches can replace an unreachable empty default",()=>{
  const rule=(field:string,operator:string,value:number|boolean,action:string)=>({
    condition:{field,operator,value},actions:[action],deferred:false});
  const empty={condition:null,actions:[],deferred:false};
  const draft=(a:unknown,b:unknown,last=empty)=>({routes:[{event:"item",reads:["read"],after:null,rules:[a,b,last]}]});
  const first=rule("age","<",9,"hold"),second=rule("age",">=",9,"send");
  const original=draft(first,second);
  assert.equal(compileDraft(original).at(-1),"item 2: otherwise then do send.");
  assert.equal(original.routes[0]!.rules.length,3);
  assert.equal(compileDraft(draft(rule("ok","=",true,"send"),rule("ok","=",false,"hold"))).at(-1),"item 2: otherwise then do hold.");
  for(const other of [rule("age",">",9,"send"),rule("age",">=",10,"send"),rule("size",">=",9,"send"),rule("age","=",false,"send")])
    assert.throws(()=>compileDraft(draft(first,other)));
  assert.throws(()=>compileDraft(draft(first,second,{...empty,deferred:true})));
  assert.throws(()=>compileDraft(draft(first,{...second,actions:[]})));
});

import {missingExamInputs} from "./portable.js";
test("supplemental exams cross facts without exposing expected actions or mixing events",()=>{
  const make=(facts:Record<string,boolean|number>,event="case")=>({
    event,lookup:"read",facts,actions:["private_expected"],deferred:false
  });
  const cases=[make({high:true}),make({high:false,n:2}),make({high:false,n:3}),make({n:7},"other")];
  const extra=missingExamInputs({cases});
  assert.deepEqual(extra,[{event:"case",facts:{high:true,n:2}},{event:"case",facts:{high:true,n:3}}]);
  assert.deepEqual(missingExamInputs({cases:[...cases,...extra.map(x=>make(x.facts))]}),[]);
  assert.throws(()=>missingExamInputs({cases:[{...cases[0],facts:{note:"untrusted"}}]}));
});

import {openingQuestion,reconcileInterviews} from "./discovery.js";
test("unsuggested interviews reconcile conflicting limits and drop superseded evidence",async()=>{
  const q=openingQuestion("Bookings",["request.created"],["read_record"]);
  for(const text of ["Bookings","request.created","read_record","equality"])assert.ok(q.includes(text));
  const asked:number[]=[];
  const verified=await reconcileInterviews(["age is at least 7","age > 7","other rule"],async(i,prompt)=>{
    assert.match(prompt,/age/);
    asked.push(i);
    return "age >= 8";
  });
  assert.deepEqual(asked,[0,1]);
  assert.deepEqual(verified,["age >= 8","other rule"]);
  await assert.rejects(reconcileInterviews(["age >= 7","age > 7"],async i=>i?"age > 7":"age >= 7"),/Unresolved/);
  await assert.rejects(reconcileInterviews(["age >= 7","age > 7"],async()=>"Unsure"),/Unresolved/);
  assert.equal((await reconcileInterviews(["age is at most 7","age <= 7"],async()=>assert.fail())).length,2);
});

import {adaptiveInterviews} from "./discovery.js";
test("two sequential reviews must terminate and may not cycle",()=>{
  const pending=resolution.replace("do","defer");
  const final="For final.event after audit.event read lookup.";
  const finish=resolution.replace("audit","final");
  assert.equal(joined(joinedSource,joinedRule,fallback,callback,pending,final,finish).routes.length,3);
  assert.throws(()=>joined(callback,pending,"For sample.event after audit.event read lookup.",
    joinedRule.replace("second.",""),fallback),/Cyclic/);
});

test("adaptive interviews reject premature certainty and replace stale advice",async()=>{
  const staff=[{id:"a",role:"staff"}];
  const question=(question:string)=>({ready:false,questions:[{person:"a",question}]});
  const done={ready:true,questions:[]};
  const ask=async (_:number,q:string)=>q==="Rules?"?"Unsure.":"Hold for consent.";
  await assert.rejects(adaptiveInterviews(staff,async (_,r)=>r===1?question("Rules?"):done,ask),/Unconfirmed/);
  assert.deepEqual(await adaptiveInterviews(staff,async (_,r)=>[question("Rules?"),question("Confirm consent?"),done][r-1],ask),["Hold for consent."]);
  await assert.rejects(adaptiveInterviews(staff,async ()=>question("Rules?"),ask),/repeated/);
});

test("sequential questions still require every role before acceptance",async()=>{
  const people=[{id:"a",role:"lead"},{id:"b",role:"reviewer"}];
  const question=(person:string)=>({ready:false,questions:[{person,question:"Which actions?"}]});
  const done={ready:true,questions:[]};
  const ask=async (i:number)=>["Wait for review","Approve or decline"][i]!;
  await assert.rejects(adaptiveInterviews(people,async (_,r)=>r===1?question("a"):done,ask),/Unconfirmed/);
  assert.deepEqual(await adaptiveInterviews(people,async (_,r)=>[question("a"),question("b"),done][r-1],ask),
    ["Wait for review","Approve or decline"]);
});

import {interviewRound} from "./discovery.js";
test("a shared dispute reaches every source and unresolved evidence stops the build",async()=>{
  const ids=["desk","manager"];
  const people=ids.map(id=>({id,role:id}));
  const rounds:string[]=[];
  const run=(consistent:boolean,uncertain:boolean)=>adaptiveInterviews(people,async(_,__,mode)=>{
    rounds.push(mode);
    return interviewRound(mode,ids,mode==="open"?
      {ready:false,questions:ids.map(person=>({person,question:"Which policy?"}))}:
      mode==="verify"?{question:"Does clearance permit release?"}:{assessment:"Verify clearance",consistent});
  },async(i,_,followup)=>uncertain && i===0?"Cannot confirm.":followup || i===1?"Wait for approval.":"Release immediately.");
  assert.deepEqual(await run(true,false),["Wait for approval.","Wait for approval."]);
  assert.deepEqual(rounds,["open","verify","review"]);
  await assert.rejects(run(false,false),/Unresolved staff conflict/);
  await assert.rejects(run(true,true),/Unconfirmed staff policy/);
});

test("an explicit opposite Boolean is a safe default only on the identical field",()=>{
  const rule=(field:string,value:boolean)=>({condition:{field,operator:"=",value},actions:["allow"],deferred:false});
  const draft=(field:string,value:boolean)=>({routes:[{event:"test",reads:["lookup"],after:null,rules:[rule("open",true),rule(field,value)]}]});
  const input=draft("open",false);
  const plan=build(...compileDraft(input));
  assert.throws(()=>decide(plan,"test",{}),/Missing/);
  assert.throws(()=>decide(plan,"test",{open:0}),/invalid/);
  assert.equal(decide(plan,"test",{open:false}).priority,2);
  assert.equal(input.routes[0].rules[1].condition.value,false);
  assert.throws(()=>compileDraft(draft("other",false)),/null/);
  assert.throws(()=>compileDraft(draft("open",true)),/null/);
});

test("complementary numeric endings retain the exact boundary and reject bad facts",()=>{
  const rule=(field:string,operator:string,value:number,action:string)=>({
    condition:{field,operator,value},actions:[action],deferred:false});
  const draft=(a:string,b:string,field="time",value=0)=>({routes:[{event:"test",reads:["lookup"],after:null,
    rules:[rule("time",a,0,"allow"),rule(field,b,value,"block")]}]});
  for(const [a,b,expected] of [["<",">=","block"],[">=","<","allow"],["<=",">","allow"],[">","<=","block"]]){
    const plan=build(...compileDraft(draft(a,b)));
    assert.equal(decide(plan,"test",{time:0}).action,expected);
    for(const facts of [{},{time:false},{time:NaN},{time:Infinity}])
      assert.throws(()=>decide(plan,"test",facts),/invalid|Invalid/);
  }
  for(const input of [draft("<",">"),draft("<=",">="),draft("<",">=","other"),draft("<",">=","time",1)])
    assert.throws(()=>compileDraft(input),/null/);
});

import {validateExam} from "./portable.js";
test("examiner cases must describe a single read sequence per event and only write actions",()=>{
  const tools:import("./interviews.js").Catalog=new Map();
  for(const name of ["a","b","save"])tools.set(name,{kind:name==="save"?"write":"read",ref:"id",title:name});
  const valid={event:"entry",lookup:"a",additional:["b"],facts:{"a.flag":true,"b.count":3},actions:["save"],deferred:false};
  assert.doesNotThrow(()=>validateExam({cases:[valid]},tools));
  for(const change of [{actions:["b"]},{after:"entry"},{facts:{flag:true}},{lookup:"save"},{lookup:"b",additional:["a"]}])
    assert.throws(()=>validateExam({cases:[valid,{...valid,...change}]},tools));
});

test("single-source examiner names require an exact lookup and evidence adds numeric boundaries",()=>{
  const tools:import("./interviews.js").Catalog=new Map([
    ["a",{kind:"read",ref:"id",title:"a"}],["save",{kind:"write",ref:"id",title:"save"}]
  ]);
  const row={event:"entry",lookup:"a",facts:{"a.n":7},actions:["save"],deferred:false};
  const parsed=validateExam({cases:[row]},tools);
  assert.deepEqual(parsed.cases[0].facts,{n:7});
  assert.deepEqual(row.facts,{"a.n":7});
  for(const facts of [{"b.n":7},{"a.n":7,n:8}])
    assert.throws(()=>validateExam({cases:[{...row,facts}]},tools));
  assert.deepEqual(missingExamInputs(parsed,["n is less than 7"]).map(x=>x.facts.n),[6,8]);
});

test("join qualification requires one explicit staff condition for this event",()=>{
  const draft={routes:[{event:"sample.event",reads:["lookup","second"],after:null,rules:[
    {condition:{field:"ready",operator:"=",value:true},actions:["allow"],deferred:false},
    {condition:null,actions:["block"],deferred:false}]}]};
  const compileWith=(...evidence:string[])=>joined(...compileDraft(draft,evidence));
  const statement="For sample.event after checking input, if second.ready is true allow.";
  assert.equal(compileWith(statement).routes[0].rules[0].condition?.field,"second.ready");
  assert.throws(()=>compileWith(statement,statement.replace("second","lookup")),/fact source/);
  for(const line of [statement.replace("sample","other"),statement.replace("second","unknown"),"For sample.event use second.ready."])
    assert.throws(()=>compileWith(line),/fact source/);
});

import {MissingEvidence,clarifyIdentifier,confirmBoundary} from "./evidenceRepair.js";
test("identifier repair only accepts a unique explicit field",async()=>{
  const error=new MissingEvidence("thing.arrived","guessed",12);
  assert.match((await clarifyIdentifier(error,async()=>["Field: count","Unsure"]))!,/count/);
  assert.equal(await clarifyIdentifier(error,async()=>["Field: count","Field: items"]),undefined);
  assert.equal(await clarifyIdentifier(error,async()=>["Field: count then write"]),undefined);
});
test("equal boundary arbitration requires two matching independent ordered answers",async()=>{
  const ask=(answers:string[])=>confirmBoundary("box.new","weight",18,async q=>{
    assert.doesNotMatch(q,/belt|track/);return answers;
  },new Set(["belt","track"]));
  const yes="Final: belt then track";
  assert.deepEqual(await ask([yes,yes]),{actions:["belt","track"],deferred:false});
  for(const other of ["Unsure","Final: track then belt","Pending: belt then track","Final: strange"])
    assert.equal(await ask([yes,other]),undefined);
  assert.equal(await ask([yes]),undefined);
});

test("independent boundary evidence must pass the entire gate, including undisputed cases",async()=>{
  const plan=build("For sample.event read lookup.","sample.event 1: if weight > 18 then do block.",fallback);
  const cases=[17,18,19].map(weight=>({event:"sample.event",lookup:"lookup",facts:{weight},
    actions:[weight>=18?"block":"allow"],deferred:false}));
  assert.equal(verifyPortable({cases},plan).pass,false);
  const staff=await confirmBoundary("sample.event","weight",18,async()=>["Final: allow","Final: allow"],new Set(["allow","block"]));
  Object.assign(cases[1],staff);
  assert.equal(verifyPortable({cases},plan).pass,true);
  cases[0].actions=["block"];
  assert.equal(verifyPortable({cases},plan).pass,false);
});
