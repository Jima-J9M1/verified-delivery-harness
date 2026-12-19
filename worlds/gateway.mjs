// Protocol fixture only. No model inference or remote access.
import {createServer} from "node:http"
import {once} from "node:events"
import {randomUUID} from "node:crypto"

export async function gateway(){
  const key=randomUUID(), calls=[]
  const server=createServer(async(req,res)=>{
    if(req.url!=="/v1/chat/completions" || req.headers.authorization!=="Bearer "+key)
      return res.writeHead(403).end()
    let body=""
    for await(const chunk of req) body+=chunk
    const {model,messages}=JSON.parse(body)
    const input=JSON.parse(messages[1].content)
    calls.push({model,input})
    const output=model==="exam-fixture"?{cases:[
      ...[3,4,5].map(quantity=>({event:"loan.requested",lookup:"read_loan",facts:{quantity,overdue:false},
        actions:quantity===5?["request_review"]:["reserve","send_receipt"],deferred:quantity===5})),
      {event:"loan.requested",lookup:"read_loan",facts:{overdue:true,quantity:6},actions:["block_loan"],deferred:false},
      {event:"kit.returned",lookup:"read_kit",facts:{},actions:["check_in"],deferred:false}
    ]}:{lines:[
      "For loan.requested read read_loan.",
      "loan.requested 1: if overdue = true then do block_loan.",
      "loan.requested 2: if quantity "+(input.prior?">":">=")+" 4 then defer request_review.",
      "loan.requested 3: otherwise then do reserve then send_receipt.",
      "For kit.returned read read_kit.",
      "kit.returned 1: otherwise then do check_in."
    ]}
    res.end(JSON.stringify({usage:{prompt_tokens:500,completion_tokens:200},
      choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}]}))
  }).listen(0,"127.0.0.1")
  await once(server,"listening")
  return {calls,close:()=>server.close(),env:{
    SIMHOURS_MODEL_OPENAI_BASE_URL:"http://127.0.0.1:"+server.address().port+"/v1",
    SIMHOURS_MODEL_API_KEY:key,SIMHOURS_BUDGET_USD:"0.1",HARNESS_MAX_USD_PER_MILLION:"2",
    HARNESS_WORKFLOW_PROVIDER:"openai-compatible",HARNESS_BUILDER_MODEL:"build-fixture",
    HARNESS_EXAMINER_MODEL:"exam-fixture"}}
}
