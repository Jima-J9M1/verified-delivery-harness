import {existsSync,readFileSync,appendFileSync} from "node:fs";
import {join} from "node:path";
import {z} from "zod";
import {askPerson,viewWorld,type WorldCredentials} from "../discovery/factoryWorldCalls.js";
import type {RuntimeStore} from "../storage.js";

const checks=z.array(z.object({
  person:z.string().min(1),question:z.string().trim().min(1),
  required:z.array(z.string().trim().min(1))
}).strict()).min(1).max(20);

// A repeat client can require fresh evidence before a reviewed release.
// Staff answers are data. Only the local checklist determines what is asked.
export async function confirmShiftPolicy(dir:string,world:WorldCredentials,db:RuntimeStore,
  view=viewWorld,ask=askPerson){
  const path=join(dir,"interviews.json");
  if(!existsSync(path))return;
  const entries=checks.parse(JSON.parse(readFileSync(path,"utf8")));
  const staff=new Set((await view(world)).personas.map(p=>p.personId));
  for(const entry of entries){
    if(!staff.has(entry.person))throw Error("Required policy owner unavailable");
    const key=JSON.stringify([entry.person,entry.question]);
    let reply=db.get<string>("shift-interviews",key);
    if(!reply){
      reply=await ask(world,entry.person,entry.question);
      db.put("shift-interviews",key,reply);
      appendFileSync(join(dir,"interviews.jsonl"),JSON.stringify({...entry,reply,at:new Date().toISOString()})+"\n",{mode:0o600});
    }
    if(!reply.trim() || !entry.required.every(term=>reply.toLowerCase().includes(term.toLowerCase())))
      throw Error("Policy evidence requires review");
  }
}
