import {appendFileSync,existsSync,mkdirSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {clientFor,markBuildComplete,reportChangeLive} from "../discovery/factoryWorldCalls.js";
import type {OrderRecord,OrderStore} from "../orders.js";
import type {InboxItem} from "../relay/types.js";
import {packageModule} from "../release/packagePolicy.js";
import {createHash} from "node:crypto";

const releases=new Map<string,any>();
const queued:InboxItem[]=[];
export async function shiftWebhook(item:InboxItem){
  const app=releases.get(item.run_id);
  if(!app){queued.push(item);return;}
  await app.webhook(item);
}
export async function shiftDelivery(owner:OrderRecord,event:string,payload:unknown,time:string,id:string){
  const app=releases.get(owner.run_id);
  if(!app)throw Error("No active shift");
  return app.deliver(event,payload,time,id);
}
export async function shiftBuild(order:OrderRecord,orders:OrderStore,root:string){
  const dir=resolve(root,"shift");
  mkdirSync(dir,{recursive:true,mode:0o700});
  const id=order.order_id, product=order.product_id;
  const base=order.kind==="new_product"?order:orders.all().find(o=>o.product_id===product && o.kind==="new_product");
  const world=order.world!;
  const log=(x:any)=>appendFileSync(resolve(dir,"events.jsonl"),JSON.stringify({at:new Date().toISOString(),...x})+"\n",{mode:0o600});
  if(!base || !world.appToken || world.factoryToken===world.appToken)throw Error("Missing release target");
  const version=order.kind==="new_product"?"v1":"v2";
  log({kind:"order",version,id,run:order.run_id,request:order.request_text});
  const file=resolve(dir,version+".mjs");
  for(;;){
    if(!existsSync(file)){await sleep(500);continue;}
    const source=readFileSync(file,"utf8");
    const hash=createHash("sha256").update(source).digest("hex");
    if(!existsSync(file+".ready") || readFileSync(file+".ready","utf8").trim()!==hash){await sleep(500);continue;}
    try{
      const mod=await import(pathToFileURL(file).href+"?v="+hash);
      const release=await packageModule(root,order,product,version,{"app.mjs":source,"mold.json":JSON.stringify(mod.mold,null,2)},async read=>{
        if(await read("app.mjs")!==source)throw Error("Changed source");
        const checks=await mod.test();
        return {pass:checks.length>0&&checks.every((x:any)=>x.pass),results:checks};
      });
      const app=startApp(order,mod,dir,log,version);
      const old=releases.get(order.run_id);
      const previous=base.workflow;
      if(!old)orders.update(base.order_id,{stage:"shift",workflow:{version,routes:[]}});
      releases.set(order.run_id,app);
      try{
        if(version==="v1")await markBuildComplete(world,id,{version,commitSha:release.commit_sha,repoUrl:release.repo_url.startsWith("https://")?release.repo_url:undefined});
        else await reportChangeLive(world,id,version,release.commit_sha);
      }catch(err){if(old)releases.set(order.run_id,old);else {releases.delete(order.run_id);orders.update(base.order_id,{stage:"interviews",workflow:previous});} throw err;}
      orders.update(base.order_id,{state:"live",stage:"shift",workflow:{version,routes:[]},release,note:"Serving "+version});
      if(base!==order)orders.update(id,{state:"live",stage:"shift",release,note:"Activated "+version});
      log({kind:"live",version,commit:release.commit_sha});
      for(const item of queued.splice(0))await shiftWebhook(item).catch(()=>log({kind:"callback-error"}));
      return;
    }catch(e){log({kind:"build-error",detail:String(e).slice(0,300)});while(existsSync(file+".ready")&&readFileSync(file+".ready","utf8").trim()===hash)await sleep(500);}
  }
}

function startApp(order:OrderRecord,mod:any,dir:string,log:(x:any)=>void,version:string){
  const world=order.world!;
      const appWorld={mcpUrl:world.mcpUrl,factoryToken:world.appToken!};
      const call=async(name:string,args:any)=>{
        if(name.startsWith("teamchat_") && args.channel?.startsWith("#"))args={...args,channel:args.channel.slice(1),idempotency_key:args.idempotency_key+"-channel"};
        const c=await clientFor(appWorld);
        const r=await c.callTool({name,arguments:args});
        if(r.isError)throw Error("Tool rejected "+name);
        return r.structuredContent??r.content;
      };
      const app=mod.start({call,dir,log,version,run:order.run_id});

  return app;
}
export async function restoreShift(order:OrderRecord,root:string){
  const dir=resolve(root,"shift");
  const version=order.workflow!.version;
  if(!/^v[12]$/.test(version))throw Error("Bad shift version");
  const file=resolve(dir,version+".mjs");
  const hash=createHash("sha256").update(readFileSync(file)).digest("hex");
  if(hash!==readFileSync(file+".ready","utf8").trim())throw Error("Release digest mismatch");
  const mod=await import(pathToFileURL(file).href+"?v="+hash);
  const log=(x:any)=>appendFileSync(resolve(dir,"events.jsonl"),JSON.stringify({at:new Date().toISOString(),...x})+"\n",{mode:0o600});
  releases.set(order.run_id,startApp(order,mod,dir,log,version));
  log({kind:"restored",version});
}
