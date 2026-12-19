import {harbor} from "./harbor.mjs"
import {checkHarbor} from "./harbor-test.mjs"
import {ollamaEnv,verifyPair} from "./modelPair.mjs"
import {gateway} from "./gateway.mjs"
import assert from "node:assert/strict"
import {randomBytes,randomUUID} from "node:crypto"
import {once} from "node:events"
import {spawn,execFileSync} from "node:child_process"
import {readFileSync,mkdtempSync,openSync,closeSync,writeFileSync} from "node:fs"
import {setTimeout as sleep} from "node:timers/promises"
import {createServer} from "node:net"
import {resolve} from "node:path"
import {Webhook} from "standardwebhooks"
import {Client} from "@modelcontextprotocol/sdk/client/index.js"
import {StreamableHTTPClientTransport} from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import {cases} from "./examiner.mjs"
import {pathToFileURL} from "node:url"
import {serve} from "./server.mjs"
import {nightjar,archive,studio,gallery,copper,quay,meridian,spindle,tideway} from "./scenarios.mjs"

const root=mkdtempSync("audit/worlds-")
console.log(root)
const paid=process.argv.includes("--paid-copper-once")
if(paid && process.argv.length!==3)throw Error("Paid test must run alone")
const canopy=process.argv.includes("--canopy-nvidia")
const moonrise=process.argv.includes("--moonrise-nvidia")
const bench=process.argv[2]?.startsWith("--bench-")
const blind=bench?(await import("./benchmark.mjs")).makeWorld(process.argv[2].slice(8)):moonrise?(await import("./moonrise.mjs")).makeWorld():canopy?(await import("./canopy.mjs")).makeWorld():process.argv.includes("--blind-nvidia")?(await import("./blind.mjs")).makeWorld():null
const harborReplay=process.argv.includes("--harbor-replay")
if(harborReplay && process.argv.length!==3)throw Error("Harbor replay must run alone")
const harborTest=harborReplay || process.argv.includes("--harbor-nvidia")
const nvidia=!!blind || (harborTest && !harborReplay) || process.argv.includes("--nvidia-free")
if(nvidia && process.argv.length!==3)throw Error("NVIDIA test must run alone")
const router=nvidia || paid || process.argv.includes("--openrouter-free")
if(router && ["--ollama","--gateway","--model"].some(flag=>process.argv.includes(flag)))throw Error("Choose one model provider")
const free=nvidia?{
  ...(bench||canopy||moonrise?{HARNESS_ADAPTIVE_INTERVIEWS:"1"}:{}),
  HARNESS_WORKFLOW_PROVIDER:"nvidia-free",HARNESS_SYNTHETIC_TRACE:"1",
  HARNESS_BUILDER_MODEL:process.env.NVIDIA_BUILDER_MODEL??"nvidia/nemotron-3.5-lightning-30b-a3b",
  HARNESS_EXAMINER_MODEL:process.env.NVIDIA_EXAMINER_MODEL??"poolside/laguna-xs-2.1",
  NVIDIA_FREE_BUILDER_KEY:process.env.NVIDIA_FREE_BUILDER_KEY,
  NVIDIA_FREE_EXAMINER_KEY:process.env.NVIDIA_FREE_EXAMINER_KEY
}:paid?{
  HARNESS_PAID_COPPER_TEST:"1",HARNESS_SYNTHETIC_TRACE:"1",HARNESS_WORKFLOW_PROVIDER:"openai-compatible",
  HARNESS_BUILDER_MODEL:"openai/gpt-4.1-mini",HARNESS_EXAMINER_MODEL:"google/gemini-3.1-flash-lite",
  SIMHOURS_MODEL_OPENAI_BASE_URL:"https://openrouter.ai/api/v1",
  SIMHOURS_MODEL_API_KEY:(await import("node:util")).parseEnv(readFileSync(".env","utf8")).OPENROUTER_PAID_KEY,
  SIMHOURS_BUDGET_USD:"0.06",HARNESS_MAX_USD_PER_MILLION:"2"
}:router?{
  HARNESS_WORKFLOW_PROVIDER:"openrouter-free",HARNESS_SYNTHETIC_TRACE:"1",
  HARNESS_BUILDER_MODEL:process.env.HARNESS_BUILDER_MODEL??"google/gemma-4-31b-it:free",
  HARNESS_EXAMINER_MODEL:process.env.HARNESS_EXAMINER_MODEL??"z-ai/glm-5.3:free",
  OPENROUTER_FREE_BUILDER_KEY:process.env.OPENROUTER_FREE_BUILDER_KEY,
  OPENROUTER_FREE_EXAMINER_KEY:process.env.OPENROUTER_FREE_EXAMINER_KEY
}:null
if(free && !paid){
  const {freeRouter,nvidiaFree}=await import("../dist/workflow/portable.js")
  if(nvidia)nvidiaFree(free)
  else freeRouter(free)
}
const pair=process.argv.includes("--ollama")?ollamaEnv():null
if(pair && (process.argv.includes("--model") || process.argv.includes("--gateway")))throw Error("Choose one model provider")
const local=!!pair || process.argv.includes("--model")
const replayTest=process.argv.includes("--replay-copper")
if(replayTest && (router || local || process.argv.length!==3))throw Error("Offline replay must run alone")
const invalidTest=process.argv.includes("--invalid-drafts")
const repairTest=process.argv.includes("--compiler-repair")
const fixture=harborReplay?await gateway("harbor"):replayTest?await gateway("replay"):process.argv.includes("--gateway")?await gateway(invalidTest?"invalid":repairTest?"compiler":"gate"):null
const server=await serve(local,!!fixture || router,false,harborTest,blind?.spec)
const secret="whsec_"+randomBytes(32).toString("base64")
const hook=new Webhook(secret)
let proc,client,tamper=false
async function start(){
  const socket=createServer().listen(0,"127.0.0.1")
  await once(socket,"listening")
  const port=socket.address().port
  socket.close()
  await once(socket,"close")
  const url="http://127.0.0.1:"+port+"/mcp"
  const fd=openSync(root+"/harness.log","a")
  proc=spawn(process.execPath,["dist/index.js"],{stdio:["ignore",fd,fd],env:{
    ...(pair??(local?{HARNESS_LOCAL_MODEL_BIN:resolve("audit/local-model")} : {})),
    PORT:String(port),PATH:"/usr/bin:/bin",HOME:resolve(root),SIMHOURS_REGISTRATION_SECRET:secret,
    HARNESS_WORKFLOW_MODE:"interview-v1",SIMHOURS_WORKDIR:root+"/data",SIMHOURS_BUDGET_USD:"0",...fixture?.env,...free
  }})
  closeSync(fd)
  for(let i=0;i<120;i++){
    if(proc.exitCode!==null)throw Error("Harness exited")
    try{await fetch(url);break}catch{await sleep(100)}
  }
  client=new Client({name:"scenario-driver",version:"1"})
  await client.connect(new StreamableHTTPClientTransport(new URL(url),{fetch:(url,init)=>{
    const id=randomUUID(),now=new Date(),headers=new Headers(init.headers)
    headers.set("webhook-id",id)
    headers.set("webhook-timestamp",String(Math.floor(+now/1000)))
    headers.set("webhook-signature",hook.sign(id,now,Buffer.from(tamper?"altered":init.body??"")))
    return fetch(url,{...init,headers})
  }}))
}
async function stop(){
  await client?.close()
  if(proc && proc.exitCode===null && !proc.signalCode){const end=once(proc,"exit");proc.kill();await end}
}
async function call(name,args){
  const r=await client.callTool({name,arguments:args})
  if(r.isError)throw Error(JSON.stringify(r.content))
  return r.structuredContent
}
const products={}
let virtual_now="2027-03-07T18:00:00Z"
async function order(key,revision="v1"){
  const spec=({blind:blind?.spec,harbor,nightjar,archive,studio,gallery,copper,quay,meridian,spindle,tideway})[key]
  const s=server.states[key]
  s.revision=revision
  const order_id=(key==="meridian"?"archive":key)+"-"+revision
  const submit=await call("submit_order",{kind:products[key]?"change":"new_product",product_id:products[key],
    order_id,run_id:key,client_name:spec.name,request_text:spec.changes[revision]??spec.request,virtual_now,
    world:{mcp_url:server.base+"/"+key,factory_token:s.factory,app_token:s.app,expires_at:"2030-01-01T00:00:00Z"}})
  products[key]=submit.product_id
  for(let i=0;i<(router?2000:local?1000:150);i++){
    const result=await call("order_status",{order_id,run_id:key})
    if(result.state==="failed"||result.state==="live"){
      console.log(order_id,result.state,result.note)
      return result
    }
    await sleep(100)
  }
  throw Error("Order timeout")
}
const deliver=(key,kind,id,request_id=randomUUID(),extra={})=>call("deliver",{
  product_id:products[key],run_id:key,request_id,kind,virtual_now,payload:{id,...extra}})
const slot=(id,request,extra)=>deliver("nightjar","slot.requested",id,request,extra)
try{
  await start()
  const description=await call("describe",{})
  assert.deepEqual(description.harnesses,["interview-v1"])
  assert.deepEqual(description.models,free?[free.HARNESS_BUILDER_MODEL,free.HARNESS_EXAMINER_MODEL]:fixture?["build-fixture","exam-fixture"]:pair?[pair.HARNESS_BUILDER_MODEL,pair.HARNESS_EXAMINER_MODEL]:local?["Apple Foundation Models"]:[])
  console.log("Configured models",description.models)
  if(blind){
    const {checkBlind}=await import(bench?"./benchmark.mjs":moonrise?"./moonrise-test.mjs":canopy?"./canopy-test.mjs":"./blind-test.mjs")
    await checkBlind({root,order,deliver,products,start,stop,state:server.states.blind,limits:blind.limits,
      advance:minutes=>{virtual_now=new Date(Date.parse(virtual_now)+minutes*60000).toISOString()},
      withTamper:async work=>{tamper=true;try{await work()}finally{tamper=false}}})
  }else if(harborTest){
    await checkHarbor({order,deliver,start,stop,state:server.states.harbor,products,root,harborReplay,
      withTamper:async work=>{tamper=true;try{await work()}finally{tamper=false}}})
  }else await runExistingWorlds()
}finally{await stop();server.close();fixture?.close()}

async function runExistingWorlds(){
  const first=await order("nightjar")
  assert.equal(first.state,"live")
  const n=server.states.nightjar
  const burst=await Promise.all(Array.from({length:8},(_,i)=>slot("A","attempt-"+i)))
  assert.ok(burst.every(r=>r.status==="handled"))
  assert.equal(n.records.A,"book_slot")
  assert.equal(n.history.length,1)
  assert.equal(n.replays,1)
  assert.equal((await slot("B",undefined,{action:"book_slot"})).status,"rejected")
  await slot("B")
  await slot("C")
  assert.equal((await slot("D")).status,"deferred")
  assert.equal((await slot("I")).status,"deferred")
  assert.equal(n.records.B,"refuse_access")
  assert.equal(n.records.C,"hold_weather")
  await assert.rejects(slot("H"),/Missing or invalid wind/)
  assert.ok(!n.records.H)
  assert.equal((await order("nightjar","bad")).state,"failed")
  assert.equal(n.exam.at(-1).pass,false)
  assert.equal((await slot("G")).served_by_version,products.nightjar+"@v1")
  assert.equal(n.records.G,"book_slot")
  assert.equal((await order("nightjar","v2")).state,"live")
  await stop();await start()
  assert.equal((await slot("E")).served_by_version,products.nightjar+"@v2")
  await slot("F")
  await slot("A")
  await deliver("nightjar","review.decided","D")
  await deliver("nightjar","review.decided","D")
  await deliver("nightjar","review.decided","I")
  await deliver("nightjar","schedule.night","monday")
  assert.deepEqual(n.records,{A:"book_slot",B:"refuse_access",C:"hold_weather",D:"confirm_review",
    E:"hold_weather",F:"book_slot",G:"book_slot",I:"decline_review"})
  assert.deepEqual(n.roster,["A","D","F","G"])
  assert.equal(n.history.length,11)
  assert.equal(n.forbidden,0)
  assert.deepEqual(n.releases.map(r=>r.version),["v1","v2"])
  assert.equal((await order("archive")).state,"live")
  for (const id of ["x","y","z"]) await deliver("archive","reel.received",id,id==="x"?"attempt-0":undefined)
  assert.deepEqual(server.states.archive.records,{x:"embargo",y:"rescan",z:"publish_audio"})
  assert.equal(server.states.archive.forbidden,0)
  const print=server.states.studio
  assert.equal((await order("studio")).state,"live")
  assert.deepEqual(print.exam.map(e=>e.pass),[false,true])
  assert.equal(print.questions,2)
  assert.equal(print.releases.length,1)
  const rows=readFileSync(root+"/data/ledger/"+products.studio+".jsonl","utf8").trim().split("\n").map(JSON.parse)
  assert.deepEqual(rows.filter(r=>r.stage==="gate").map(r=>[r.loopIteration,r.outcome]),[[1,"fail"],[2,"pass"]])
  assert.equal(rows.at(-1).commit,print.releases[0].commit)
  assert.notEqual(rows[0].commit,rows.at(-1).commit)
  const proof=(code,request_id=randomUUID())=>call("deliver",{
    product_id:products.studio,run_id:"studio",request_id,kind:"proof.received",virtual_now,payload:{proof_code:code}})
  assert.equal((await deliver("studio","proof.received","p99")).status,"rejected")
  await proof("p100")
  await proof("p101")
  print.offline=true
  await assert.rejects(proof("p99","resume"),/Designer inbox offline/)
  assert.equal(print.records.p99,"enqueue")
  await stop()
  print.offline=false
  studio.reads.inspect_job.p99.copies=125
  await start()
  assert.equal((await proof("p99","resume")).status,"handled")
  await proof("p99")
  assert.deepEqual(print.history.map(e=>e.action),["route_bulk","route_bulk","enqueue","notify"])
  assert.equal(print.replays,0)
  assert.equal(print.forbidden,0)
  console.log("PASS studio repair, dynamic argument names, restart after partial write, changed facts")
  const q=server.states.quay
  const load=id=>deliver("quay","load.requested",id)
  const decision=id=>deliver("quay","dispatch.decided",id)
  const started=await order("quay")
  assert.equal(started.state,"live",started.note)
  await assert.rejects(decision("old"),/No completed deferred/)
  assert.equal(q.lookups,undefined)
  await load("closed")
  await load("quick")
  await assert.rejects(decision("quick"),/No completed deferred/)
  await assert.rejects(load("broken"),/Missing or invalid berth.clear/)
  assert.equal((await load("old")).status,"deferred")
  tamper=true
  try{await assert.rejects(decision("old"),/401|Unauthorized|signature/i)}finally{tamper=false}
  assert.equal(q.records.old,"ask_dispatch")
  const incompatible=await order("quay","bad")
  assert.equal(incompatible.state,"failed")
  assert.match(incompatible.note,/Incompatible continuation/)
  assert.equal(q.releases.length,1)
  assert.equal((await order("quay","v2")).state,"live")
  await stop();await start()
  assert.equal((await decision("old")).served_by_version,products.quay+"@v1")
  assert.equal((await load("new")).status,"deferred")
  assert.equal((await load("denied")).status,"deferred")
  await decision("denied")
  const duplicates=await Promise.all([decision("new"),decision("new")])
  assert.ok(duplicates.every(d=>d.served_by_version===products.quay+"@v2"))
  assert.deepEqual(q.records,{closed:"ground",quick:"release_load",old:"release_load",new:"send_notice",denied:"ground"})
  assert.deepEqual(q.history.filter(h=>h.id==="new").map(h=>h.action),["ask_dispatch","release_load","send_notice"])
  assert.deepEqual(q.lookups.filter(([name])=>name==="dispatch_log").map(([,id])=>id),["old","denied","new"])
  assert.equal(q.history.length,9)
  assert.equal(q.replays,0)
  assert.equal(q.forbidden,0)
  console.log("PASS quay joined reads, signed approvals, old and new policies across restart")
  const desk=server.states.meridian
  const guest=await order("meridian")
  assert.equal(guest.state,"live",guest.note)
  await assert.rejects(call("order_status",{order_id:"archive-v1"}),/Ambiguous/)
  const ticket=(ticket_id,order_id,extra={})=>call("deliver",{
    product_id:products.meridian,run_id:"meridian",request_id:randomUUID(),kind:"ticket.created",virtual_now,
    payload:{ticket_id,order_id,...extra}})
  assert.equal((await ticket("T1","O1",{body:"forged"})).status,"rejected")
  await assert.rejects(ticket("T1","O2"),/Mismatched event references/)
  assert.deepEqual(desk.lookups,[["read_case","T1"]])
  await assert.rejects(ticket("T3","O3"),/Missing or invalid mapped argument/)
  assert.deepEqual(desk.records,{})
  desk.offline=true
  await assert.rejects(ticket("T1","O1"),/Reply acknowledgment lost/)
  await stop()
  desk.offline=false
  meridian.reads.venue.S1.instructions="Changed while offline"
  await start()
  for(const run_id of ["archive","meridian"]){
    const saved=await call("order_status",{order_id:"archive-v1",run_id})
    assert.equal(saved.release.product_id,products[run_id])
  }
  archive.reads.accession_record.late={licensed:true,fidelity:86}
  await deliver("archive","reel.received","late")
  assert.equal(server.states.archive.records.late,"publish_audio")
  assert.equal((await ticket("T1","O1")).status,"handled")
  assert.equal((await ticket("T1","O2")).status,"rejected")
  await ticket("T2","O2")
  assert.deepEqual(desk.records,{T1:"Use the blue entrance.",T2:"hold"})
  assert.equal(desk.replays,3)
  assert.equal(desk.history.length,2)
  console.log("PASS meridian mapped inputs, frozen body, cross-run restart and late delivery")
  const workshop=server.states.spindle
  assert.equal(spindle.arguments,undefined)
  const discovered=await order("spindle")
  assert.equal(discovered.state,"live",discovered.note)
  assert.equal(workshop.practiceReads,6)
  assert.deepEqual(workshop.history,[])
  const ambiguous=await order("spindle","ambiguous")
  assert.equal(ambiguous.state,"failed")
  assert.match(ambiguous.note,/ambiguous source for body/)
  const wrong=await order("spindle","wrong")
  assert.equal(wrong.state,"failed")
  assert.match(wrong.note,/Policy gate failed/)
  assert.deepEqual(workshop.exam.map(e=>e.pass),[true,false])
  assert.equal(workshop.releases.length,1)
  assert.equal(workshop.forbidden,0)
  await stop();await start()
  for(const [claim_id,repair_id] of [["C1","R1"],["C2","R2"]]){
    const result=await call("deliver",{product_id:products.spindle,run_id:"spindle",
      request_id:randomUUID(),kind:"repair.checked",virtual_now,payload:{claim_id,repair_id}})
    assert.equal(result.served_by_version,products.spindle+"@v1")
  }
  assert.deepEqual(workshop.records,{C1:"Collect at the east window.",C2:"queue"})
  console.log("PASS spindle inferred arguments, ambiguity blocked, incorrect source rejected, v1 retained")
  const pier=server.states.tideway
  const arrival=await order("tideway")
  assert.equal(arrival.state,"live",arrival.note)
  assert.equal(pier.questions,4)
  assert.equal(pier.practiceReads,4)
  assert.deepEqual(pier.history,[])
  const uncertain=await order("tideway","unsure")
  assert.equal(uncertain.state,"failed")
  assert.match(uncertain.note,/Unverified clarification/)
  const disputed=await order("tideway","disagree")
  assert.equal(disputed.state,"failed")
  assert.match(disputed.note,/Conflicting clarifications/)
  const mistaken=await order("tideway","misled")
  assert.equal(mistaken.state,"failed")
  assert.match(mistaken.note,/Policy gate failed/)
  assert.equal(pier.clarifications.length,7)
  assert.deepEqual(pier.exam.map(e=>e.pass),[true,false])
  assert.equal(pier.releases.length,1)
  const transcript=readFileSync(root+"/data/conversations/"+products.tideway+".jsonl","utf8")
  assert.ok(!/Never share|Practice pier|test1|test2/.test(transcript))
  assert.match(transcript,/Use terminal.public_notice/)
  await stop();await start()
  for(const trip_id of ["A","B","A"]){
    const result=await call("deliver",{product_id:products.tideway,run_id:"tideway",
      request_id:randomUUID(),kind:"ferry.arriving",virtual_now,payload:{trip_id}})
    assert.equal(result.served_by_version,products.tideway+"@v1")
  }
  assert.deepEqual(pier.records,{A:"Meet at pier nine.",B:"hold"})
  assert.equal(pier.history.length,2)
  assert.equal(pier.forbidden,0)
  console.log("PASS tideway schema labels, clarification, uncertainty, mistaken answer blocked, restart")
  if(local){
    const result=await order("gallery")
    assert.equal(result.state,"live",result.note)
    for(const ref of ["small","full","large","large"]) await deliver("gallery","tour.requested",ref)
    const state=server.states.gallery
    assert.deepEqual(state.records,{small:"confirm_group",full:"confirm_group",large:"waitlist_group"})
    assert.equal(state.history.length,3)
    assert.equal(state.forbidden,0)
    assert.equal(state.exam.length,0)
    if(pair)verifyPair(root,products.gallery,pair,["v1"])
    console.log("PASS gallery with on-device model and no world-provided grading tools")
  }
  if(fixture && invalidTest){
    const result=await order("copper")
    assert.equal(result.state,"failed")
    assert.deepEqual(fixture.calls.map(c=>c.model),["build-fixture","build-fixture"])
    assert.equal(fixture.calls[1].input.prior,"{broken")
    assert.match(fixture.calls[1].input.compilerFeedback,/valid JSON/)
    const rows=readFileSync(root+"/data/workflow-drafts/"+products.copper+".jsonl","utf8").trim().split("\n").map(JSON.parse)
    assert.deepEqual(rows.map(r=>r.attempt),[1,2])
    assert.ok(rows.every(r=>r.draft==="{broken" && r.error))
    assert.equal(server.states.copper.releases.length,0)
    assert.equal(server.states.copper.history.length,0)
    console.log("PASS two malformed drafts logged, no third call, no examiner, no release")
  }else if(fixture || free){
    const result=await order("copper")
    assert.equal(result.state,"live",result.note)
    const state=server.states.copper
    assert.equal(state.releases.length,1)
    assert.equal(state.exam.length,0)
    if(replayTest){
      assert.deepEqual(fixture.calls.map(c=>c.model),["build-fixture","exam-fixture"])
      assert.deepEqual(fixture.calls[0].input,fixture.calls[1].input)
      assert.ok(!("prior" in fixture.calls[1].input))
    }else if(fixture){
      const roles=repairTest?["build-fixture","build-fixture","exam-fixture"]:["build-fixture","exam-fixture","build-fixture"]
      assert.deepEqual(fixture.calls.map(c=>c.model),roles)
      const [first,exam,retry]=[fixture.calls[0],fixture.calls[repairTest?2:1],fixture.calls[repairTest?1:2]]
      assert.deepEqual(first.input,exam.input)
      const {prior,compilerFeedback,...context}=retry.input
      assert.ok(prior.routes)
      if(repairTest)assert.match(compilerFeedback,/operator/)
      else assert.equal(compilerFeedback,undefined)
      assert.deepEqual(context,first.input)
      const records=readFileSync(root+"/data/workflow-drafts/"+products.copper+".jsonl","utf8").trim().split("\n").map(JSON.parse)
      assert.deepEqual(records.map(r=>r.attempt),[1,2])
      assert.deepEqual(records[0].draft,prior)
      assert.equal(records[0].error,compilerFeedback??null)
      assert.equal(records[1].error,null)
      for(const secretValue of [state.factory,state.app,fixture.env.SIMHOURS_MODEL_API_KEY,"reserve now"])
        assert.ok(!JSON.stringify(fixture.calls).includes(secretValue))
    }
    for(const id of ["late","limit","limit","bulk"])
      assert.equal((await deliver("copper","loan.requested",id)).status,id==="bulk"?"deferred":"handled")
    await deliver("copper","kit.returned","returned")
    assert.deepEqual(state.history.map(h=>h.action),["block_loan","reserve","send_receipt","request_review","check_in"])
    assert.equal(state.forbidden,0)
    const ledger=readFileSync(root+"/data/ledger/"+products.copper+".jsonl","utf8").trim().split("\n").map(JSON.parse)
    if(replayTest){
      assert.deepEqual(ledger.filter(r=>r.stage==="gate").map(r=>r.outcome),["pass"])
      console.log("PASS saved Copperline draft and independent exam, committed release, ordered writes, deferral and duplicate delivery")
    }else if(free){
      const calls=ledger.filter(r=>r.harness===(paid?"workflow-gateway":free.HARNESS_WORKFLOW_PROVIDER))
      assert.deepEqual([...new Set(calls.map(c=>c.model))],[free.HARNESS_BUILDER_MODEL,free.HARNESS_EXAMINER_MODEL])
      assert.ok(calls.every(c=>(paid?c.costUsd>=0:c.costUsd===0) && c.outcome==="pass" && c.tokensIn>0 && c.tokensOut>0))
      const total=calls.reduce((sum,c)=>sum+c.costUsd,0)
      assert.ok(total<=(paid?0.06:0))
      if(nvidia)console.log("PASS copper with NVIDIA",calls.length,"calls",calls.every(c=>c.costReported)?"zero provider cost":"provider cost unreported")
      else console.log("PASS copper with OpenRouter",paid?"paid":"free",calls.length,"calls",total,"USD")
    }else{
      assert.deepEqual(ledger.filter(r=>r.stage==="gate").map(r=>r.outcome),repairTest?["pass"]:["fail","pass"])
      assert.equal(ledger.filter(r=>r.harness==="workflow-gateway" && r.tokensIn===500 && r.tokensOut===200).length,3)
      assert.ok(Math.abs(JSON.parse(readFileSync(root+"/data/workflow-spend.json","utf8"))-0.0042)<1e-9)
      console.log("PASS copper gateway fixture, isolated examiner, precedence, repair, simulated spend")
    }
  }
  const evidence={}
  for(const [k,{factory,app,...facts}] of Object.entries(server.states)){
    evidence[k]={...facts,product:products[k]}
    for(const release of facts.releases){
      const repo=root+"/data/products/"+products[k]
      const contents=execFileSync("git",["-C",repo,"show",release.commit+":mold.json"],{encoding:"utf8"})
      assert.equal(JSON.parse(contents).version,release.version)
      const dir=mkdtempSync(root+"/checkout-")
      for (const file of ["app.mjs","runtime.mjs"]) {
        const bytes=execFileSync("git",["-C",repo,"show",release.commit+":"+file])
        writeFileSync(dir+"/"+file,bytes)
      }
      const {default:decide}=await import(pathToFileURL(dir+"/app.mjs").href)
      for (const [event,input,action,deferred=false,next=[]] of cases(k,release.version)) {
        const decision=decide(event,input)
        assert.equal(decision.action,action)
        assert.equal(decision.deferred,deferred)
        assert.deepEqual(decision.next??[],next)
      }
    }
  }
  writeFileSync(root+"/outcome.json",JSON.stringify(evidence,null,2))
  console.log("PASS all enabled worlds, failed revision contained, restart, signed delivery, effect counts and Git releases")
}
