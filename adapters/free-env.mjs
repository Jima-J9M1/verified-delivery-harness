import {readFileSync} from "node:fs"
import {parseEnv} from "node:util"
import {spawnSync} from "node:child_process"

const file=parseEnv(readFileSync(".env","utf8"))
const env={PATH:process.env.PATH,HOME:process.env.HOME}
for(const name of ["OPENROUTER_FREE_BUILDER_KEY","OPENROUTER_FREE_EXAMINER_KEY","HARNESS_BUILDER_MODEL","HARNESS_EXAMINER_MODEL"]){
  const value=process.env[name]??file[name]
  if(value)env[name]=value.trim()
}
for(const key of [env.OPENROUTER_FREE_BUILDER_KEY,env.OPENROUTER_FREE_EXAMINER_KEY]){
  if(!key || [file.OPENROUTER_PAID_KEY,process.env.OPENROUTER_PAID_KEY].some(p=>p?.trim()===key))
    throw Error("Missing free key or paid key reused in test configuration")
}
const result=spawnSync(process.execPath,["worlds/run.mjs","--openrouter-free"],{env,stdio:"inherit"})
process.exitCode=result.status??1
