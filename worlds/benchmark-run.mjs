import {worlds} from "./benchmark.mjs"
import {createHash} from "node:crypto"
import {spawnSync} from "node:child_process"
import {readFileSync,readdirSync,writeFileSync,mkdtempSync,existsSync} from "node:fs"

process.umask(0o077)
const dir=mkdtempSync("audit/benchmark-")
console.log(dir)
function fingerprint(){
  const hash=createHash("sha256")
  function add(path){
    for(const entry of readdirSync(path,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      const name=path+"/"+entry.name
      if(entry.isDirectory())add(name)
      else if(entry.isFile())hash.update(name+"\0").update(readFileSync(name)).update("\0")
    }
  }
  for(const path of ["src","dist","worlds","adapters"])add(path)
  return hash.digest("hex")
}
const fingerprintBefore=fingerprint()
const report={fingerprintBefore,worlds:Object.keys(worlds),runs:[],passed:0}
for(const key of report.worlds){
  if(fingerprint()!==fingerprintBefore)throw Error("Code changed before "+key)
  console.log("Starting",key)
  const result=spawnSync(process.execPath,["adapters/nvidia-env.mjs","--bench-"+key],{encoding:"utf8"})
  const log=result.stdout??""
  writeFileSync(dir+"/"+key+".log",log+(result.stderr??""))
  const root=log.match(/^audit\/worlds-[A-Za-z0-9_-]+$/m)?.[0]
  const data=root && existsSync(root+"/benchmark.json")?JSON.parse(readFileSync(root+"/benchmark.json","utf8")):null
  const unchanged=fingerprint()===fingerprintBefore
  const pass=result.status===0 && data?.key===key && data.complete===true && unchanged
  const row={key,root,pass,unchanged,exit:result.status,checks:data?.checks.length??0,failedAt:pass?null:data?.failedAt??"runner"}
  report.runs.push(row)
  if(pass)report.passed++
  writeFileSync(dir+"/report.json",JSON.stringify(report,null,2)+"\n")
  console.log(JSON.stringify(row))
  if(!unchanged)throw Error("Benchmark freeze violated")
}
console.log("First-attempt passes",report.passed,"of",report.worlds.length)
if(report.passed!==report.worlds.length)process.exitCode=1
