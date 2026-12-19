import type { Workflow } from "./runtime.js";
import { compile } from "./compiler.js";

export type Arguments=Record<string,Record<string,string>>;
export interface Binding { kind:"read"|"write"; ref:string; key?:string; fields?:string[]; descriptions?:Record<string,string>; title:string }
export type Catalog = Map<string,Binding>;

// Writes with extra string arguments require an explicit mapping at compile time.
export function binding(t:{
  name:string; title?:string; annotations?:{readOnlyHint?:boolean; idempotentHint?:boolean; title?:string};
  inputSchema:{properties?:unknown;required?:string[]}
}): Binding | undefined {
  const props=t.inputSchema.properties as Record<string,{type?:string;description?:string}> | undefined;
  if (!props) return;
  const fields=Object.keys(props);
  if (!fields.every(f=>/^[a-zA-Z][\w]*$/.test(f) && props[f]?.type==="string" &&
      t.inputSchema.required?.includes(f))) return;
  const descriptions=Object.fromEntries(fields.sort().flatMap(f=>{
    const text=props[f]?.description;
    return typeof text==="string" && text.trim() && text.length<=256 ? [[f,text.trim()]] : [];
  }));
  const meta={title:t.title??t.annotations?.title??t.name,
    ...(Object.keys(descriptions).length?{descriptions}:{})};
  if (fields.length===1 && t.annotations?.readOnlyHint===true)
    return {kind:"read",ref:fields[0]!,...meta};
  const keys=fields.filter(f=>/^(idempotency_key|dedupe_key|request_key)$/.test(f));
  if (fields.length>=2 && fields.length<=9 && keys.length===1 && t.annotations?.idempotentHint===true &&
      t.annotations.readOnlyHint!==true){
    const args=fields.filter(f=>f!==keys[0]).sort();
    const refs=args.filter(f=>/_id$/.test(f));
    if(args.length>1 && refs.length!==1) return;
    return {kind:"write",ref:refs[0]??args[0]!,key:keys[0],...meta,...(args.length>1?{fields:args}:{})};
  }
}

const comparisons:Record<string,string>={
  "more than":">","over":">","at least":">=","under":"<","less than":"<","at most":"<=","exactly":"="
};

// Translate a bounded English decision list. One answer owns one entire
// event, so precedence never depends on the order people are interviewed.
function translate(answer:string,events:Record<string,string>,catalog:Catalog):string {
  const lookup=(phrase:string,kind:Binding["kind"])=>{
    const hits=[...catalog].filter(([,b])=>b.kind===kind&&b.title.toLowerCase()===phrase.toLowerCase());
    if(hits.length!==1) throw Error("Missing or ambiguous capability: "+phrase);
    return hits[0]![0];
  };
  if(!/^When /i.test(answer.trim()))return answer;
  const [header,...sentences]=answer.trim().split(/(?<=\.)\s+/);
  const source=/^When (.+?), (.+)\.$/i.exec(header!);
  if(!source || !Object.hasOwn(events,source[1]!))throw Error("Unknown event description");
  const event=events[source[1]!]!;
  const lines=["For "+event+" read "+lookup(source[2]!,"read")+"."];
  for(const [i,sentence] of sentences.entries()){
    const conditional=/^If (\w+) (?:is|are) (more than|over|at least|less than|under|at most|exactly) (\d+), (.+)\.$/i.exec(sentence);
    const fallback=/^Otherwise, (.+)\.$/i.exec(sentence);
    if(!conditional && !fallback)throw Error("Unrecognized interview sentence");
    const test=conditional ? "if "+conditional[1]+" "+comparisons[conditional[2]!.toLowerCase()]+" "+conditional[3] : "otherwise";
    const actions=(conditional?.[4] ?? fallback![1]!).split(/,? then /i).map(a=>lookup(a,"write"));
    lines.push(event+" "+(i+1)+": "+test+" then do "+actions.join(" then ")+".");
  }
  return lines.join("\n");
}

// Route mappings come from the service contract, never from ticket text.
export function bindArguments(plan:Workflow,contracts:Record<string,Arguments>={}){
  const invalid=()=>{throw Error("Invalid workflow argument mapping");};
  if(Object.keys(contracts).some(event=>!plan.routes.some(r=>r.event===event))) invalid();
  for(const route of plan.routes){
    const reads=[route.lookup,...route.additional??[]];
    const writes=[...new Set(route.rules.flatMap(r=>[r.action,...r.next??[]]))];
    const map=Object.hasOwn(contracts,route.event)?contracts[route.event]:undefined;
    if(!map){
      if(writes.some(name=>plan.bindings?.[name]?.fields)) invalid();
      continue;
    }
    const names=[...reads,...writes];
    if(Object.keys(map).length!==names.length || names.includes("input")) invalid();
    const available=new Set(["input"]);
    for(const name of names){
      const b=plan.bindings![name]!;
      const fields=b.fields??[b.ref];
      const args=map[name];
      if(!Object.hasOwn(map,name) || !args || Object.keys(args).length!==fields.length)
        throw Error("Incomplete workflow argument mapping");
      for(const field of fields){
        const path=args[field];
        const match=/^([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)$/.exec(path??"");
        if(!match || !available.has(match[1]!) || !Object.hasOwn(args,field)) invalid();
        if(path?.startsWith("input.") && field!==b.ref) invalid();
      }
      if(b.kind==="read") available.add(name);
    }
    route.args=map;
  }
  return plan;
}

export function interviewRoutes(replies:string[],catalog:Catalog,version:string,events:Record<string,string>):Workflow {
  const plan=compile(replies.map(a=>translate(a,events,catalog)),new Map([...catalog].map(([k,v])=>[k,v.kind])),version);
  const required=Object.values(events);
  if(required.length && (required.length!==plan.routes.length || !plan.routes.every(r=>required.includes(r.event))))
    throw Error("Event coverage does not match the brief");
  const names=plan.routes.flatMap(r=>[r.lookup,...r.additional??[],...r.rules.flatMap(rule=>[rule.action,...rule.next??[]])]);
  plan.bindings=Object.fromEntries(names.map(name=>[name,catalog.get(name)!]));
  return plan;
}

export function interviewPlan(replies:string[],catalog:Catalog,version:string,events:Record<string,string>,contracts?:Record<string,Arguments>):Workflow {
  return bindArguments(interviewRoutes(replies,catalog,version,events),contracts);
}
