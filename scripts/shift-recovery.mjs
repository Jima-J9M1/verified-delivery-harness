// Local-only crash drill. No inherited provider credentials or live endpoints.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";

const full=process.argv.includes("--full") ? await import("./practice-shift.mjs") : null;
const root=mkdtempSync(join(tmpdir(),"shift-drill-"));
const dir=join(root,"shift");
mkdirSync(dir);
const plan={client:"Practice"};
for(const version of ["v1","v2"]){
  const source=full ? full.moduleFor(version,dir) : `import {appendFileSync} from 'node:fs';
export const mold={version:"${version}"};
export async function test(){return [{id:"version",pass:mold.version==="${version}"}]}
export function start({dir}){return {deliver:async()=>{
  appendFileSync(dir+"/effects","${version}\\n");
  return {status:"handled",summary:mold.version};
}}}`;
  writeFileSync(join(dir,version+".mjs"),source);
  plan[version]={request:"Install "+version,sha256:createHash("sha256").update(source).digest("hex")};
}
writeFileSync(join(dir,"plan.json"),JSON.stringify(plan));
const inbox=[], replies=new Map(), reports=[];
let built=false, dropped=false, worker, disconnect=false, connections=0;
const server=createServer(async(req,res)=>{
  if(req.method!=="POST"){res.writeHead(405).end();return}
  let body="";
  for await(const chunk of req)body+=chunk;
  const {id,params,method}=JSON.parse(body);
  if(id===undefined){res.writeHead(202).end();return}
  let result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"practice",version:"1"}};
  if(method==="initialize")connections++;
  if(method==="tools/call"){
    const {name,arguments:a}=params;
    const data={ok:true,data:{}};
    if(name==="endpoint_inbox_next"){
      await delay(full ? 15 : 40);
      if(disconnect){res.destroy();return}
      data.item=inbox.shift()??null;
    }else if(name==="endpoint_reply"){
      if(a.message_id==="first"&&!dropped){dropped=true;res.destroy();return}
      replies.set(a.message_id,a);
    }else if(name==="mark_build_complete")built=true;
    else if(name==="report_change_live"){
      reports.push(a.commit_sha);
      if(!full && reports.length===1)return; // drop the worker before report confirmation
    }else if(full && name!=="endpoint_inbox_ack"){
      data.data={status:"ok",response:full.service(name,a)};
    }
    result={content:[],structuredContent:data};
  }
  res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({jsonrpc:"2.0",id,result}));
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const url="http://127.0.0.1:"+server.address().port;
let supervised=false;
const start=(supervise=false)=>{
  supervised=supervise;
  if(supervised)writeFileSync("/run/secrets/relay_key","swrelay.v1.practice-only",{flag:"wx"});
  worker=spawn(process.execPath,[supervised?"dist/relay/supervisor.js":"dist/index.js"],{stdio:"inherit",env:{
    PATH:process.env.PATH,HOME:root,HARNESS_RELAY_ONLY:"1",HARNESS_SHIFT:"1",HARNESS_SHIFT_PLAN:"1",
    HARNESS_WORKFLOW_MODE:"interview-v1",SIMHOURS_WORKDIR:root,SIMHOURS_BUDGET_USD:"0",
    SIMHOURS_RELAY_URL:url,SIMHOURS_RELAY_KEY:"practice-only"
  }});
};
async function until(check,label){
  for(let i=0;i<250;i++){
    if(check())return;
    if(worker.exitCode!==null)throw Error("Worker exited");
    await delay(50);
  }
  throw Error("Timeout "+label+" "+JSON.stringify([...replies]));
}
async function stop(){
  if(worker?.exitCode===null && !worker.signalCode){
    const done=once(worker,"exit");
    worker.kill(supervised?"SIGTERM":"SIGKILL");
    await done;
  }
}
const send=(message_id,tool,args)=>inbox.push({kind:"call",tool,run_id:"test",message_id,args});
const order={client_name:"Practice",run_id:"test",virtual_now:"2026-12-20T00:00:00Z",
  world:{mcp_url:url,factory_token:"factory",app_token:"app",expires_at:"2099-01-01"}};
try{
  start(Boolean(full));
  send("build","submit_order",{...order,kind:"new_product",order_id:"initial",request_text:plan.v1.request});
  await until(()=>built&&replies.has("build"),"build");
  const product_id=replies.get("build").output.product_id;
  if(full){
    await full.run({product_id,send,order,plan,inbox,replies,until,dir});
  }else{
  const delivery={product_id,kind:"ticket.created",request_id:"one",payload:{ticket_id:"1"},virtual_now:order.virtual_now};
  send("first","deliver",delivery);
  await until(()=>dropped,"lost reply");
  await stop();
  start();
  await until(()=>replies.has("first") && connections>=4,"recovered receipt");
  const before=connections;
  disconnect=true;
  await until(()=>connections>before,"reconnect after repeated failed polls");
  disconnect=false;
  assert.equal(replies.get("first").output.summary,"v1");
  send("change","submit_order",{...order,kind:"change",order_id:"change",product_id,request_text:plan.v2.request});
  await until(()=>reports.length===1,"change reporting");
  await stop();
  start(process.argv.includes("--supervised"));
  await until(()=>reports.length===2 && readFileSync(join(dir,"events.jsonl"),"utf8").includes('"kind":"live","version":"v2"'),"recovered change");
  assert.match(reports[0],/^[0-9a-f]{40}$/);
  assert.equal(reports[1],reports[0]);
  send("duplicate","deliver",delivery);
  send("fresh","deliver",{...delivery,request_id:"two",payload:{ticket_id:"2"}});
  await until(()=>replies.has("duplicate")&&replies.has("fresh"),"replay");
  assert.deepEqual(replies.get("duplicate").output,replies.get("first").output);
  assert.equal(replies.get("fresh").output.summary,"v2");
  assert.equal(readFileSync(join(dir,"effects"),"utf8"),"v1\nv2\n");
  if(supervised)assert.equal(readFileSync("/tmp/relay-ok","utf8"),"ok");
  console.log("PASS poll reconnect, lost reply, restart during change, same commit, stable duplicate, new v2 delivery");
  }
}finally{
  await stop();
  server.close();
  server.closeAllConnections();
  rmSync(root,{recursive:true,force:true});
}
