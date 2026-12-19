import {readFileSync} from "node:fs"
import {parseEnv} from "node:util"
import {spawnSync} from "node:child_process"
import {fileURLToPath} from "node:url"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
process.umask(0o077)
const file=parseEnv(readFileSync(".env","utf8"))
const env={PATH:process.env.PATH,HOME:process.env.HOME}
for(const [role,alias] of [["BUILDER","NVIDIA_FREE_FREE_API"],["EXAMINER","NVIDEIA_FREE_API_2"]]){
  const key="NVIDIA_FREE_"+role+"_KEY"
  const value=(file[key]??file[alias]??"").trim()
  if(!/^nvapi-\S+$/.test(value)||value===file.OPENROUTER_PAID_KEY?.trim())throw Error("Invalid "+key)
  env[key]=value
  const model="NVIDIA_"+role+"_MODEL"
  if(process.env[model]||file[model])env[model]=process.env[model]??file[model]
}
const result=spawnSync(process.execPath,["worlds/run.mjs",process.argv[2]?.startsWith("--bench-")?process.argv[2]:process.argv[2]==="--moonrise"?"--moonrise-nvidia":process.argv[2]==="--canopy"?"--canopy-nvidia":process.argv[2]==="--blind"?"--blind-nvidia":process.argv[2]==="--harbor"?"--harbor-nvidia":"--nvidia-free"],{env,stdio:"inherit"})
process.exitCode=result.status??1
