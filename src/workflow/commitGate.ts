import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { GateResult } from "../checks/gate.js";
import { decide } from "./runtime.js";

type ReadBlob=(file:string)=>Promise<string>;
const runner=`
  import run from "./app.mjs";
  import {readFileSync} from "node:fs";
  const cases=JSON.parse(readFileSync(0,"utf8"));
  process.stdout.write(JSON.stringify(cases.map(([event,facts])=>run(event,facts))));
`;

// Only execute the trusted compiler's exact bytes. The child receives no
// model credentials, customer tokens, expected answers or repository path.
export async function verifyWorkflowCommit(read:ReadBlob, files:Record<string,string>,
  examine:(evaluate:typeof decide)=>Promise<GateResult>):Promise<GateResult>{
  const inputs:unknown[]=[];
  const expected:unknown[]=[];
  const result=await examine((plan,event,facts)=>{
    const rule=decide(plan,event,facts);
    inputs.push([event,facts]);
    expected.push(rule);
    return rule;
  });
  const dir=await mkdtemp(join(tmpdir(),"workflow-gate-"));
  let pass=false;
  try {
    for(const name of ["app.mjs","runtime.mjs","mold.json"]){
      const contents=await read(name);
      if(contents!==files[name]) throw Error("Commit content mismatch");
      await writeFile(join(dir,name),contents,{flag:"wx"});
    }
    if(!inputs.length) throw Error("Empty examination");
    const output=await new Promise<string>((resolve,reject)=>{
      const child=execFile(process.execPath,["--input-type=module","-e",runner],
        {cwd:dir,env:{},timeout:5000,maxBuffer:1024*1024,encoding:"utf8"},
        (error,stdout)=>error?reject(error):resolve(stdout));
      child.stdin?.on("error",reject);
      child.stdin?.end(JSON.stringify(inputs));
    });
    pass=isDeepStrictEqual(JSON.parse(output),JSON.parse(JSON.stringify(expected)));
  } catch {
    // Keep a failed gate row even for missing blobs and import failures.
    pass=false;
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
  return {pass:result.pass && pass,results:[...result.results,{
    id:"committed-module",description:"Git export replay of "+inputs.length+" examiner cases",pass
  }]};
}
