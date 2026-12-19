import type { Arguments } from "./interviews.js";
import type { Workflow } from "./runtime.js";

export interface Sample {
  event:string;
  facts:Record<string,unknown>;
  payload?:Record<string,string>;
}
type Read=(name:string,args:Record<string,string>)=>Promise<Record<string,unknown>>;

export type Clarify=(event:string,target:string,paths:string[])=>Promise<string>;

// Compare complete labels, never a substring or a fuzzy score.
function label(text:string){
  return text.replace(/([a-z])([A-Z])/g,"$1 $2").toLowerCase().split(/[^a-z0-9]+/)
    .filter(Boolean).map(word=>word==="identifier"?"id":word).join(" ");
}

// Interviews establish read order. Practice data establishes which prior
// service can supply each required field. Never use a value as a tool name.
export async function inferArguments(plan:Workflow,samples:Sample[],read:Read,clarify?:Clarify){
  const contracts:Record<string,Arguments>=Object.create(null);
  for(const route of plan.routes){
    const probes=samples.filter(s=>s.event===route.event);
    if(!probes.some(s=>s.payload)) continue;
    const input=probes.map(s=>{
      if(!s.payload) throw Error("Incomplete practice payloads");
      return s.payload;
    });
    const fields=Object.keys(input[0]!).sort();
    if(input.length<2 || input.length>32 || input.some(row=>
      JSON.stringify(Object.keys(row).sort())!==JSON.stringify(fields)))
      throw Error("Inconsistent practice payloads");
    const rows=new Map<string,Record<string,unknown>[]>();
    const used=new Set<string>();
    const args:Arguments=Object.create(null);
    async function source(tool:string,field:string,isRef:boolean){
      const description=plan.bindings![tool]!.descriptions?.[field];
      const choices:{path:string;key:string;records:Record<string,unknown>[]}[]=[];
      if(isRef) for(const key of fields) choices.push({path:"input."+key,key,records:input});
      for(const [name,records] of rows){
        for(const key of new Set(records.flatMap(row=>Object.keys(row)))){
          if(/^[A-Za-z_]\w{0,63}$/.test(key)) choices.push({path:name+"."+key,key,records});
        }
      }
      const exact=choices.filter(c=>c.key===field);
      const direct=exact.find(c=>c.records===input);
      const aliases=choices.filter(c=>label(c.key)===label(field) ||
        (description && label(c.key)===label(description)));
      const matches=direct?[direct]:[...new Set([...exact,...aliases])];
      const valid=(choice:typeof choices[number])=>choice.records.every(row=>{
        const v=row[choice.key];
        return Object.hasOwn(row,choice.key) && typeof v==="string" && !!v.trim() && v.length<=(isRef?160:4096);
      });
      let selected=matches.length===1?matches[0]:undefined;
      if(!selected && clarify){
        const options=(matches.length?matches:choices).filter(valid);
        if(options.length && options.length<=16){
          const answer=await clarify(route.event,tool+"."+field,options.map(c=>c.path).sort());
          selected=options.find(c=>c.path===answer);
        }
      }
      if(!selected) throw Error("Missing or ambiguous source for "+field);
      if(!valid(selected)) throw Error("Invalid practice field "+field);
      const {path,key,records}=selected;
      if(records===input) used.add(key);
      return {path,values:records.map(row=>row[key] as string)};
    }
    for(const name of [route.lookup,...route.additional??[]]){
      const tool=plan.bindings![name]!;
      if(tool.kind!=="read" || name==="input") throw Error("Invalid practice read");
      const {path,values}=await source(name,tool.ref,true);
      const primary=path.slice("input.".length);
      if(name===route.lookup && new Set(values).size<2) throw Error("Distinct primary references required");
      args[name]={[tool.ref]:path};
      const records:Record<string,unknown>[]=[];
      for(const value of values) records.push(await read(name,{[tool.ref]:value}));
      if(name===route.lookup && records.some((row,i)=>fields.some(f=>
        f!==primary && (!Object.hasOwn(row,f) || row[f]!==input[i]![f]))))
        throw Error("Mismatched practice references");
      rows.set(name,records);
    }
    // Require the grading inputs to describe the same records we read.
    // Use the runtime's field names, including qualification on joined reads.
    for(const rule of route.rules){
      const c=rule.condition;
      if(!c) continue;
      const [tool,field]=route.additional ? c.field.split(".") : [route.lookup,c.field];
      const records=rows.get(tool!);
      if(!records || probes.some((sample,i)=>!Object.hasOwn(sample.facts,c.field) ||
          !Object.hasOwn(records[i]!,field!) || records[i]![field!]!==sample.facts[c.field]))
        throw Error("Practice facts disagree with service records");
    }
    for(const name of new Set(route.rules.flatMap(rule=>[rule.action,...rule.next??[]]))){
      const b=plan.bindings![name]!;
      const mapped:Record<string,string>=Object.create(null);
      for(const field of b.fields??[b.ref]) mapped[field]=(await source(name,field,field===b.ref)).path;
      args[name]=mapped;
    }
    if(used.size!==fields.length) throw Error("Unconsumed practice reference");
    contracts[route.event]=args;
  }
  return contracts;
}
