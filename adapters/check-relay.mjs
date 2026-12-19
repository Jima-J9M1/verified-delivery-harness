import {parseEnv} from "node:util"
import {readFileSync,mkdtempSync} from "node:fs"
import {spawn} from "node:child_process"
import {resolve} from "node:path"
const key=parseEnv(readFileSync(".env","utf8")).SIMHOURS_RELAY_KEY?.trim()
if(!key?.startsWith("swrelay.v1."))throw Error("Missing relay key")
const root=resolve(mkdtempSync("audit/contract-"))
console.log(root)
const proc=spawn(process.execPath,["dist/index.js"],{stdio:["ignore","inherit","inherit"],
  env:{HOME:root,PATH:"/usr/bin:/bin",HARNESS_RELAY_ONLY:"1",SIMHOURS_RELAY_KEY:key,
    SIMHOURS_WORKDIR:root+"/data",SIMHOURS_BUDGET_USD:"0",HARNESS_WORKFLOW_MODE:"interview-v1"}})
const stop=()=>proc.kill("SIGTERM")
const timer=setTimeout(stop,180000)
process.once("SIGINT",stop)
process.once("SIGTERM",stop)
proc.once("exit",code=>{clearTimeout(timer);process.exitCode=code??0})
