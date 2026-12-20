import {parseEnv} from "node:util";
import {readFileSync,existsSync} from "node:fs";
import {resolve,join} from "node:path";
process.umask(0o077);
const root=resolve(process.argv[2]||"");
if(!process.argv[2]||!existsSync(join(root,"shift","plan.json")))throw Error("Expected reviewed shift directory");
const key=parseEnv(readFileSync(".env","utf8")).SIMHOURS_RELAY_KEY;
if(!key?.startsWith("swrelay.v1."))throw Error("Missing relay key");
for(const k of Object.keys(process.env))if(!["PATH","HOME","TMPDIR"].includes(k))delete process.env[k];
Object.assign(process.env,{HARNESS_RELAY_ONLY:"1",SIMHOURS_RELAY_KEY:key,SIMHOURS_WORKDIR:root,
  SIMHOURS_BUDGET_USD:"0",HARNESS_WORKFLOW_MODE:"interview-v1",HARNESS_SHIFT:"1",HARNESS_SHIFT_PLAN:"1",
  HARNESS_REPO_URL:"https://github.com/Jima-J9M1/verified-delivery-harness",
  HARNESS_MODELS:"GPT-6 Codex (prior product development only)",HARNESS_CODING_HARNESSES:"verified-delivery-harness"});
await import("../dist/index.js");
