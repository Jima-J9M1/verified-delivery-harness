import {parseEnv} from "node:util"
import {readFileSync} from "node:fs"
import {nvidiaFree} from "../dist/workflow/portable.js"

const file=parseEnv(readFileSync(new URL("../.env",import.meta.url),"utf8"))
const {keys,models}=nvidiaFree({
  NVIDIA_FREE_BUILDER_KEY:file.NVIDIA_FREE_BUILDER_KEY??file.NVIDIA_FREE_FREE_API,
  NVIDIA_FREE_EXAMINER_KEY:file.NVIDIA_FREE_EXAMINER_KEY??file.NVIDEIA_FREE_API_2,
  HARNESS_BUILDER_MODEL:process.env.NVIDIA_BUILDER_MODEL??file.NVIDIA_BUILDER_MODEL??"nvidia/nemotron-3.5-lightning-30b-a3b",
  HARNESS_EXAMINER_MODEL:process.env.NVIDIA_EXAMINER_MODEL??file.NVIDIA_EXAMINER_MODEL??"poolside/laguna-xs-2.1",
  OPENROUTER_PAID_KEY:file.OPENROUTER_PAID_KEY
})
await Promise.all(["builder","examiner"].map(async role=>{
  const model=models[role]
  try{
    const r=await fetch("https://integrate.api.nvidia.com/v1/chat/completions",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(35000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+keys[role]},
      body:JSON.stringify({model,max_tokens:256,...(model.includes("nemotron-3.5")?{chat_template_kwargs:{enable_thinking:false}}:{}),temperature:0,stream:false,
        messages:[{role:"user",content:'Respond with only the JSON object {"ok":true}.'}]})
    })
    if(!r.ok){console.log(role,model,"HTTP",r.status,((await r.text()).match(/temperature|reasoning|stream|template|token limit|unsupported|parameter|model unavailable/gi)??[]).slice(0,4));process.exitCode=1;return}
    const data=await r.json()
    const valid=data.model===model && (data.usage?.cost??0)===0 && data.choices?.[0]?.message?.content?.includes("true")
    console.log(role,model,"HTTP",r.status,"returned",String(data.model).replace(/[^a-zA-Z0-9._\/-]/g,"").slice(0,96),"finish",data.choices?.[0]?.finish_reason,"check",!!valid)
    if(!valid)process.exitCode=1
  }catch(e){console.log(role,model,e.name);process.exitCode=1}
}))
