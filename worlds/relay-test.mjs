import {ollamaEnv,verifyPair} from "./modelPair.mjs"
// Loopback only. Exercise the outbound MCP client and both relay pollers.
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {spawn} from "node:child_process"
import {once} from "node:events"
import {resolve} from "node:path"
import {readFileSync,mkdtempSync,openSync,closeSync} from "node:fs"
import {setTimeout as sleep} from "node:timers/promises"
import express from "express"
import {z} from "zod"
import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js"
import {StreamableHTTPServerTransport} from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import {serve} from "./server.mjs"
import {nightjar,parcel} from "./scenarios.mjs"

const root=mkdtempSync("audit/relay-")
console.log(root)
const pair=process.argv.includes("--ollama")?ollamaEnv():null
if(pair && (process.argv.includes("--model") || process.argv.includes("--gateway")))throw Error("Choose one model provider")
const model=!!pair || process.argv.includes("--model")
const world=await serve(false,false,model)
const token=randomUUID(), pending=[], replies=new Map(), acked=new Set()
const relay=express()
relay.use(express.json())
relay.post("/relay",async(req,res)=>{
  if(req.get("authorization")!=="Bearer "+token)return res.sendStatus(401)
  const server=new McpServer({name:"local-relay",version:"1"})
  const ok=structuredContent=>({structuredContent,content:[{type:"text",text:JSON.stringify(structuredContent)}]})
  server.registerTool("endpoint_inbox_next",{inputSchema:{wait_s:z.number()}},async()=>{
    if(!pending.length)await sleep(30)
    return ok({item:pending.shift()??null})
  })
  server.registerTool("endpoint_inbox_ack",{inputSchema:{message_id:z.string()}},async({message_id})=>{
    acked.add(message_id)
    return ok({acknowledged:true})
  })
  server.registerTool("endpoint_reply",{inputSchema:{message_id:z.string(),output:z.record(z.string(),z.unknown()).optional(),error:z.unknown().optional()}},async r=>{
    if(!acked.has(r.message_id))throw Error("Reply before acknowledgment")
    replies.set(r.message_id,r)
    return ok({received:true})
  })
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined})
  await server.connect(transport)
  res.on("close",()=>{void transport.close();void server.close()})
  await transport.handleRequest(req,res,req.body)
})
const http=relay.listen(0,"127.0.0.1")
await once(http,"listening")
const fd=openSync(root+"/harness.log","w")
const child=spawn(process.execPath,["dist/index.js"],{stdio:["ignore",fd,fd],env:{
  PORT:"0",PATH:"/usr/bin:/bin",SIMHOURS_RELAY_KEY:token,
  SIMHOURS_RELAY_URL:"http://127.0.0.1:"+http.address().port+"/relay",
  HARNESS_RELAY_ONLY:"1",
  ...(pair??(model?{HARNESS_LOCAL_MODEL_BIN:resolve("audit/local-model")} : {})),
  SIMHOURS_WORKDIR:root+"/data",HARNESS_WORKFLOW_MODE:"interview-v1",SIMHOURS_BUDGET_USD:"0"
}})
closeSync(fd)
const run_id="relay-rehearsal",virtual_now="2027-03-07T18:00:00Z"
async function call(tool,args,kind="call"){
  const message_id=randomUUID(),start=performance.now()
  pending.push({message_id,run_id,kind,tool,args})
  while(!replies.has(message_id)){
    if(child.exitCode!==null || performance.now()-start>5000)throw Error("No reply for "+tool)
    await sleep(10)
  }
  const reply=replies.get(message_id)
  assert.equal(reply.error,undefined,JSON.stringify(reply.error))
  assert.ok(reply.output)
  return reply.output
}
try{
  const description=await call("describe",{},"health")
  assert.equal(description.contract_version,"1")
  assert.deepEqual(description.harnesses,["interview-v1"])
  assert.deepEqual(description.models,pair?[pair.HARNESS_BUILDER_MODEL,pair.HARNESS_EXAMINER_MODEL]:model?["Apple Foundation Models"]:[])
  console.log("Configured models",description.models)
  const state=world.states.nightjar
  const order={run_id,virtual_now,order_id:"first",kind:"new_product",client_name:nightjar.name,request_text:nightjar.request,
    world:{mcp_url:world.base+"/nightjar",factory_token:state.factory,app_token:state.app,expires_at:"2030-01-01T00:00:00Z"}}
  const [a,b]=await Promise.all([call("submit_order",order),call("submit_order",order)])
  assert.equal(a.accepted,true)
  assert.equal(a.product_id,b.product_id)
  async function live(order_id){
    for(let i=0;i<(model?1800:60);i++){
      const status=await call("order_status",{order_id})
      if(status.state==="live")return status
      assert.notEqual(status.state,"failed",status.note)
      await sleep(100)
    }
    throw Error("Order did not become live")
  }
  await live("first")
  const product_id=a.product_id
  const input={product_id,virtual_now,request_id:"one",kind:"slot.requested",payload:{id:"A"}}
  const [x,y]=await Promise.all([call("deliver",input),call("deliver",input)])
  assert.deepEqual(x,y)
  assert.equal(x.status,"handled")
  assert.equal(state.history.length,1)
  state.revision="v2"
  const change=await call("submit_order",{...order,order_id:"second",product_id:order.order_id,kind:"change",request_text:nightjar.changes.v2})
  assert.equal(change.accepted,true)
  assert.equal(change.product_id,product_id)
  await live("second")
  const z=await call("deliver",{...input,request_id:"two",payload:{id:"E"}})
  assert.equal(z.served_by_version,product_id+"@v2")
  assert.equal(state.records.E,"hold_weather")
  assert.equal(state.releases.length,2)
  function gateEvidence(product,commit){
    const rows=readFileSync(root+"/data/releases/"+product+".jsonl","utf8").trim().split("\n").map(JSON.parse)
    const release=rows.find(r=>r.commit===commit)
    assert.ok(release?.pass && release.results.some(c=>c.id==="committed-module" && c.pass))
    return release
  }
  for(const release of state.releases)gateEvidence(product_id,release.commit)
  if(model){
    const desk=world.states.parcel
    const parcelOrder={...order,order_id:"third",client_name:parcel.name,request_text:parcel.request,
      world:{...order.world,mcp_url:world.base+"/parcel",factory_token:desk.factory,app_token:desk.app}}
    const placed=await call("submit_order",parcelOrder)
    const status=await live("third")
    const release=gateEvidence(placed.product_id,status.release.commit_sha)
    assert.equal(desk.exam.length,0)
    assert.equal(desk.releases.length,1)
    assert.equal(desk.releases[0].commit,status.release.commit_sha)
    assert.equal(release.results.filter(r=>r.id.startsWith("boundary-") && r.pass).length,3)
    const deliverParcel=async(id,version)=>{
      const reply=await call("deliver",{product_id:placed.product_id,virtual_now,kind:"parcel.arrived",
        request_id:randomUUID(),payload:{id}})
      assert.equal(reply.status,"handled")
      assert.equal(reply.served_by_version,placed.product_id+"@"+version)
    }
    for(const id of ["light","edge","heavy","edge"])await deliverParcel(id,"v1")
    assert.deepEqual(desk.records,{light:"assign_locker",edge:"send_to_counter",heavy:"send_to_counter"})
    desk.revision="v2"
    const update=await call("submit_order",{...parcelOrder,order_id:"fourth",kind:"change",
      product_id:placed.product_id,request_text:parcel.changes.v2})
    assert.equal(update.accepted,true)
    await deliverParcel("during","v1")
    assert.equal(desk.records.during,"assign_locker")
    const revised=await live("fourth")
    assert.equal(desk.releases.length,2)
    assert.equal(desk.releases[1].commit,revised.release.commit_sha)
    const gate=gateEvidence(placed.product_id,revised.release.commit_sha)
    assert.equal(gate.results.filter(r=>r.id.startsWith("boundary-") && r.pass).length,3)
    const calls=()=>readFileSync(root+"/data/model-calls/"+placed.product_id+".jsonl","utf8")
    const before=calls()
    await Promise.all(["after","equal","below","after"].map(id=>deliverParcel(id,"v2")))
    await deliverParcel("during","v1")
    assert.equal(calls(),before)
    assert.deepEqual(desk.records,{light:"assign_locker",edge:"send_to_counter",heavy:"send_to_counter",
      during:"assign_locker",after:"send_to_counter",equal:"send_to_counter",below:"assign_locker"})
    assert.equal(desk.history.length,7)
    assert.equal(desk.forbidden,0)
    assert.equal(desk.exam.length,0)
    if(pair)verifyPair(root,placed.product_id,pair,["v1","v2"])
    console.log("PASS parcel on-device change, 10 deliveries, 7 unique effects, v1 replay and v2 boundaries",
      desk.releases.map(r=>r.commit))
  }
  assert.equal(acked.size,replies.size)
  console.log("PASS local relay, health, duplicate order, status, duplicate delivery, change and v2 traffic",replies.size,"replies")
}finally{
  child.kill()
  http.close()
  world.close()
}
