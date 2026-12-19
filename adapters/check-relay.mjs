import {parseEnv} from "node:util"
import {readFileSync,mkdtempSync} from "node:fs"
import {spawn} from "node:child_process"
import {resolve} from "node:path"
const key=parseEnv(readFileSync(".env","utf8")).SIMHOURS_RELAY_KEY?.trim()
if(!key?.startsWith("swrelay.v1."))throw Error("Missing relay key")
const rehearsal=process.argv.includes("--rehearsal")
const resume=process.env.HARNESS_REHEARSAL_DIR
if(resume && (!rehearsal || !/^audit\/contract-[a-zA-Z0-9]+$/.test(resume)))throw Error("Invalid rehearsal path")
const root=resolve(resume??mkdtempSync("audit/contract-"))
if(resume){
  const {OrderStore}=await import("../dist/orders.js")
  const orders=new OrderStore(root+"/data/orders.json")
  for(const order of orders.all()){
    if(order.state==="failed" && order.kind==="new_product" && order.stage==="workflow_rejected")
      orders.forRun(order.run_id).update(order.order_id,{state:"queued",stage:"retry_view"})
  }
}
console.log(root)
const proc=spawn(process.execPath,["dist/index.js"],{stdio:["ignore","inherit","inherit"],
  env:{HOME:root,PATH:"/usr/bin:/bin",HARNESS_RELAY_ONLY:"1",HARNESS_FACTORY_REHEARSAL:rehearsal?"1":"0",SIMHOURS_RELAY_KEY:key,
    SIMHOURS_WORKDIR:root+"/data",SIMHOURS_BUDGET_USD:"0",HARNESS_WORKFLOW_MODE:"interview-v1"}})
const stop=()=>proc.kill("SIGTERM")
const timer=setTimeout(stop,process.argv.includes("--rehearsal")?900000:180000)
process.once("SIGINT",stop)
process.once("SIGTERM",stop)
proc.once("exit",code=>{clearTimeout(timer);process.exitCode=code??0})
