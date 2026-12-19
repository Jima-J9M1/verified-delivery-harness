import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Ledger } from "../stageLoop/ledger.js";
import { runGate } from "../checks/gate.js";
import { boundaryChecks } from "../checks/boundaries.js";
import { haldenTrailChecks } from "../checks/haldenTrailChecks.js";
import type { KnownEngine } from "../pipeline/knownEngineJob.js";
import type { OrderRecord, ReleaseRecord } from "../orders.js";

export class GateRejected extends Error {}

const execute = promisify(execFile);
const busy = new Set<string>();

// Package only trusted, compiled modules and JSON data. No world text is
// executed, passed to a shell, or included in the product as examiner code.
export async function packagePolicy(dataDir: string, order: OrderRecord, product: string,
  engine: KnownEngine): Promise<ReleaseRecord> {
  const {mold,decide} = engine;
  const deposit = mold.version.startsWith("deposit-");
    const source = await readFile(new URL(deposit ? "../policy/deposit.js" : "../policy/engine.js",import.meta.url),"utf8");
    const files = {
      "engine.mjs":source, "mold.json":JSON.stringify(mold,null,2),
      "app.mjs":'import { readFileSync } from "node:fs";\nimport { decide } from "./engine.mjs";\n'+
        'const mold = JSON.parse(readFileSync(new URL("./mold.json",import.meta.url),"utf8"));\n'+
        'export default facts => decide(mold,facts);\n',
      "README.md":"# Decision module\n\nImport app.mjs and call the default export with ReturnRequestFacts. The harness hosts MCP, approvals and payment adapters.\n",
    };
  return packageModule(dataDir,order,product,mold.version,files,async () => {
    const cases = boundaryChecks(mold,deposit);
    if (!deposit) cases.push(...haldenTrailChecks.filter(c => c.mold.version === mold.version));
    const checks = [...cases,...cases];
    return runGate(decide,checks);
  });
}

export async function packageModule(dataDir:string, order:OrderRecord, product:string, version:string,
  files:Record<string,string>, verify:(read:(file:string)=>Promise<string>)=>Promise<import("../checks/gate.js").GateResult>, attempt=1):Promise<ReleaseRecord> {
  if (!/^product-[a-f0-9]+$/.test(product)) throw Error("Expected an internal product ID");
  const cwd = resolve(dataDir, "products", product);
  if (busy.has(cwd)) throw Error("Another release is being prepared for this product");
  busy.add(cwd);
  try {
    const ledger = new Ledger(join(dataDir,"ledger",product+".jsonl"));
    const startedAt = new Date().toISOString();
    const meta = {runId:order.run_id, product, moldVersion:version, loopIteration:attempt,
      harness:"policy-packager", model:"none", tokensIn:0, tokensOut:0, costUsd:0};
    await mkdir(cwd,{recursive:true});
    const rawGit = async (...args:string[]) => (await execute("git", ["-c","core.hooksPath=/dev/null",
      "-c","user.name=Delivery Harness","-c","user.email=harness@localhost",...args],{
      cwd, timeout:10000, env:{PATH:process.env.PATH, GIT_CONFIG_NOSYSTEM:"1", GIT_CONFIG_GLOBAL:"/dev/null"}
    })).stdout;
    const git=async(...args:string[])=>(await rawGit(...args)).trim();
    await git("init","-q");
    const issue = {order:order.order_id, run:order.run_id, version, kind:order.kind, attempt};
    files["issue.json"] = JSON.stringify(issue,null,2);
    for (const [file,body] of Object.entries(files)) await writeFile(join(cwd,file),body);
    await git("add","--",...Object.keys(files));
    await git("commit","-q","--allow-empty","-m",JSON.stringify(issue));
    const commit = await git("rev-parse","HEAD");
    const built = new Date().toISOString();
    ledger.append({...meta,stage:"implement",outcome:"pass",startedAt,endedAt:built,commit});
    const verdict = await verify(file=>rawGit("show",commit+":"+file));
    const endedAt = new Date().toISOString();
    ledger.append({...meta,stage:"gate",outcome:verdict.pass?"pass":"fail",startedAt:built,endedAt,commit});
    await mkdir(join(dataDir,"releases"),{recursive:true});
    await appendFile(join(dataDir,"releases",product+".jsonl"),
      JSON.stringify({...issue,commit,endedAt,...verdict})+"\n");
    if (!verdict.pass) throw new GateRejected("Policy gate failed: "+verdict.results.filter(c=>!c.pass).map(c=>c.id).join(", "));
    let repoUrl = pathToFileURL(cwd).href;
    const remote = process.env.SIMHOURS_GIT_REMOTE;
    if (remote) {
      // Only deployment configuration may select the destination. Never use
      // client instructions as repository addresses or expose URL credentials.
      const destination = remote.startsWith("/") ? pathToFileURL(remote) : new URL(remote);
      if (!["file:", "https:", "http:"].includes(destination.protocol)) throw Error("Unsupported Git transport");
      const branch = "refs/heads/products/" + product;
      try {
        await git("push", "--", destination.href, commit + ":" + branch);
        const remoteHead = await git("ls-remote", "--", destination.href, branch);
        if (remoteHead.split(/\s+/)[0] !== commit) throw Error("Unexpected Git ref");
      } catch {
        throw Error("Product commit could not be verified at the configured Git remote");
      }
      destination.username = destination.password = destination.search = destination.hash = "";
      repoUrl = destination.href;
    }
    return {product_id:product,version:version,repo_url:repoUrl,commit_sha:commit};
  } finally { busy.delete(cwd); }
}
