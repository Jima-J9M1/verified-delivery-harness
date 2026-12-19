import { z } from "zod";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const id=z.string().regex(/^[A-Za-z_]\w*$/).max(128);
const event=z.string().regex(/^[\w.]+$/).max(128);
const condition=z.strictObject({
  field:z.string().regex(/^(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*$/).max(256),
  operator:z.enum(["=",">",">=","<","<="]),
  value:z.union([z.boolean(),z.number().int().min(-Number.MAX_SAFE_INTEGER+1).max(Number.MAX_SAFE_INTEGER-1)])
});
export const workflowDraft=z.strictObject({routes:z.array(z.strictObject({
  event,reads:z.array(id).min(1).max(4),after:event.nullable(),
  rules:z.array(z.strictObject({
    condition:condition.nullable(),actions:z.array(id).min(1).max(8),deferred:z.boolean()
  })).min(1).max(99)
})).min(1).max(50)});
export const builderSchema=z.toJSONSchema(workflowDraft,{target:"draft-7"});

// Only trusted code emits syntax for the shared interview compiler.
// Models cannot set priorities, bind arguments or supply executable code.
export function canonicalField(field:string,reads:string[]){
  const [source,property]=field.split(".");
  if(reads.length===1 && property){
    if(source!==reads[0])throw Error("Field source must match "+reads[0]);
    return property;
  }
  return field;
}

type Predicate=z.infer<typeof condition> | null | undefined;
function complements(a:Predicate,b:Predicate){
  if(!a || !b || a.field!==b.field)return false;
  const opposite:Record<string,string>={"<":">=",">=":"<",">":"<=","<=":">"};
  return typeof a.value==="boolean"
    ? typeof b.value==="boolean" && a.operator==="=" && b.operator==="=" && a.value!==b.value
    : a.value===b.value && opposite[a.operator]===b.operator;
}

// Some generators emit an exhaustive pair followed by an unreachable empty
// default. Only fold exact complements of the same, already type-checked fact.
function canonicalDraft(input:unknown){
  const parsed=workflowDraft.safeParse(input);
  if(parsed.success){
    // The interpreter checks the field type before taking either branch.
    // An explicit complementary test is therefore equivalent to the fallback.
    for(const {rules} of parsed.data.routes){
      const a=rules.at(-2)?.condition;
      const last=rules.at(-1)!;
      if(complements(a,last.condition))last.condition=null;
    }
    return parsed.data;
  }
  const candidate=z.object({routes:z.array(z.object({rules:z.array(z.unknown()).max(99)}).passthrough()).max(50)}).strict().safeParse(input);
  if(!candidate.success)throw parsed.error;
  for(const route of candidate.data.routes){
    const rules=route.rules;
    const empty=z.strictObject({condition:z.null(),actions:z.array(z.never()).length(0),deferred:z.literal(false)});
    if(rules.length<3 || !empty.safeParse(rules.at(-1)).success)continue;
    const pair=workflowDraft.shape.routes.element.shape.rules.element.array().safeParse(rules.slice(-3,-1));
    if(!pair.success)continue;
    const [a,b]=pair.data.map(rule=>rule.condition);
    if(complements(a,b))rules.splice(-2,2,{...pair.data[1],condition:null});
  }
  return workflowDraft.parse(candidate.data);
}

// Only infer a missing qualifier from a staff condition explicitly scoped
// to the requested event. Never guess by tool order or from customer data.
export function evidenceField(field:string,reads:string[],event:string,replies:string[]){
  if(reads.length<2 || field.includes("."))return field;
  const sources=new Set<string>();
  for(const reply of replies){
    if(!reply.startsWith("For "+event+" "))continue;
    const section=reply.split(/\s+For [\w.]+ /)[0];
    for(const match of section.matchAll(/\b[Ii]f (\w+)\.(\w+) (?:is |exceeds |[<>=])/g)){
      if(match[2]===field)sources.add(match[1]);
    }
  }
  const [source]=sources;
  return sources.size===1 && reads.includes(source)?source+"."+field:field;
}

export function compileDraft(input:unknown,replies:string[]=[]){
  const {routes}=canonicalDraft(input);
  const lines:string[]=[];
  for(const route of routes){
    const {event,after,reads,rules}=route;
    lines.push("For "+event+(after?" after "+after:"")+" read "+reads.join(" and ")+".");
    for(const [i,{condition:c,actions,deferred}] of rules.entries()){
      if((i===rules.length-1)!==(c===null))throw Error("Only the last rule must have condition null for "+event);
      if(c && typeof c.value==="boolean" && c.operator!=="=")throw Error("Boolean conditions require equality");
      const test=c?"if "+canonicalField(evidenceField(c.field,reads,event,replies),reads)+" "+c.operator+" "+c.value:"otherwise";
      lines.push(event+" "+(i+1)+": "+test+" then "+(deferred?"defer ":"do ")+actions.join(" then ")+".");
    }
  }
  if(lines.length>100)throw Error("Workflow exceeds 100 statements");
  return lines;
}

export class MalformedDraft extends Error {
  constructor(readonly raw:string){super("Return one valid JSON object with routes");}
}
export function decodeBuilder(raw:string){
  try{return JSON.parse(raw);}catch{throw new MalformedDraft(raw);}
}

export class DraftRejected extends Error {}
export function compilerMessage(error:unknown){
  if(error instanceof z.ZodError)return error.issues.slice(0,6)
    .map(issue=>issue.path.join(".")+" "+issue.message).join(", ").slice(0,800);
  return error instanceof Error?error.message.slice(0,800):"Invalid workflow";
}

export async function recordDraft(root:string,product:string,record:Record<string,unknown>){
  const dir=join(root,"workflow-drafts");
  await mkdir(dir,{recursive:true,mode:0o700});
  await appendFile(join(dir,product+".jsonl"),JSON.stringify({...record,at:new Date().toISOString()})+"\n",{mode:0o600});
}
