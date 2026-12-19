import {readFileSync} from "node:fs"
// Protocol fixture only. No model inference or remote access.
import {createServer} from "node:http"
import {once} from "node:events"
import {randomUUID} from "node:crypto"

export async function gateway(mode='gate'){
  const key=randomUUID(), calls=[]
  const server=createServer(async(req,res)=>{
    if(req.url!=="/v1/chat/completions" || req.headers.authorization!=="Bearer "+key)
      return res.writeHead(403).end()
    let body=""
    for await(const chunk of req) body+=chunk
    const {model,messages}=JSON.parse(body)
    const input=JSON.parse(messages[1].content)
    calls.push({model,input})
    const output=mode==="harbor"?JSON.parse(readFileSync(new URL(
      "../audit/harbor/"+(input.change?"v2":"v1")+"-"+(model==="build-fixture"?"builder-1":input.additionalInputs?"examiner-3":"examiner-1")+".json",import.meta.url),"utf8"))
      :mode==="replay"?JSON.parse(readFileSync(new URL(
      model==="exam-fixture"?"./fixtures/copper-exam.json":"./fixtures/copper-draft.json",import.meta.url),"utf8"))
      :model==="exam-fixture"?{cases:[
      ...[3,4,5].map(quantity=>({event:"loan.requested",lookup:"read_loan",facts:{quantity,overdue:false},
        actions:quantity===5?["request_review"]:["reserve","send_receipt"],deferred:quantity===5})),
      {event:"loan.requested",lookup:"read_loan",facts:{overdue:true,quantity:6},actions:["block_loan"],deferred:false},
      {event:"kit.returned",lookup:"read_kit",facts:{},actions:["check_in"],deferred:false}
    ]}:{routes:[
      {event:"loan.requested",reads:["read_loan"],after:null,rules:[
        {condition:{field:"overdue",operator:"=",value:true},actions:["block_loan"],deferred:false},
        {condition:{field:"quantity",operator:input.prior?">":mode==="gate"?">=":"invalid",value:4},actions:["request_review"],deferred:true},
        {condition:null,actions:["reserve","send_receipt"],deferred:false}
      ]},
      {event:"kit.returned",reads:["read_kit"],after:null,rules:[
        {condition:null,actions:["check_in"],deferred:false}
      ]}
    ]}
    res.end(JSON.stringify({usage:{prompt_tokens:500,completion_tokens:200},
      choices:[{finish_reason:"stop",message:{content:mode==="invalid"?"{broken":JSON.stringify(output)}}]}))
  }).listen(0,"127.0.0.1")
  await once(server,"listening")
  return {calls,close:()=>server.close(),env:{
    SIMHOURS_MODEL_OPENAI_BASE_URL:"http://127.0.0.1:"+server.address().port+"/v1",
    SIMHOURS_MODEL_API_KEY:key,SIMHOURS_BUDGET_USD:"0.1",HARNESS_MAX_USD_PER_MILLION:"2",
    ...(mode==="harbor"?{HARNESS_EXPAND_EXAM:"1"}:{}),
    HARNESS_WORKFLOW_PROVIDER:"openai-compatible",HARNESS_BUILDER_MODEL:"build-fixture",
    HARNESS_EXAMINER_MODEL:"exam-fixture"}}
}
