import { execFile } from "node:child_process";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { GateResult } from "../checks/gate.js";
import { interviewPlan, type Catalog } from "./interviews.js";
import { decide, type Workflow } from "./runtime.js";

const identifier = z.string().regex(/^[A-Za-z_]\w*$/);
const cutoff = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const policy = z.object({
  complete: z.literal(true), field: identifier, cutoff, comparison: z.enum([">",">="]),
  lower: identifier, upper: identifier, quote: z.string().trim().min(1)
}).strict();
const exam = z.object({
  clear: z.literal(true), field: identifier, boundary: cutoff,
  below: identifier, equal: identifier, above: identifier
}).strict();

export interface Evidence {
  request:string;
  change?:string;
  source:string;
  actions:Record<string,string>;
  interviews:string[];
}

export function extractPlan(output:unknown, evidence:Evidence, catalog:Catalog, events:Record<string,string>, version:string) {
  const rule=policy.parse(output);
  const sources=[...catalog].filter(([,b])=>b.kind==="read");
  const event=Object.values(events);
  if (event.length!==1 || sources.length!==1 || Object.keys(evidence.actions).length!==2 ||
      rule.field!==evidence.source || rule.lower===rule.upper ||
      !Object.hasOwn(evidence.actions,rule.lower) || !Object.hasOwn(evidence.actions,rule.upper))
    throw Error("Model rule is outside the supported tool or event contract");
  if (!evidence.interviews.some(reply=>reply.includes(rule.quote)) ||
      !rule.quote.match(/\b\d+\b/g)?.includes(String(rule.cutoff)))
    throw Error("Cutoff lacks verbatim interview evidence");
  const lookup=identifier.parse(sources[0]![0]);
  const lines=[
    "For "+event[0]+" read "+lookup+".",
    event[0]+" 1: if "+rule.field+" "+rule.comparison+" "+rule.cutoff+" then do "+rule.upper+".",
    event[0]+" 2: otherwise then do "+rule.lower+"."
  ];
  return interviewPlan(lines,catalog,version,events);
}

export function verifyExpectations(output:unknown, evidence:Evidence, plan:Workflow,evaluate=decide):GateResult {
  const test=exam.parse(output);
  const route=plan.routes[0]!;
  if (test.field!==evidence.source || test.above===test.below ||
      ![test.below,test.equal,test.above].every(a=>Object.hasOwn(evidence.actions,a)))
    throw Error("Incomplete or invalid examiner output");
  const results=[test.below,test.equal,test.above].map((expected,index)=>{
    const value=test.boundary+index-1;
    const actual=evaluate(plan,route.event,{[test.field]:value});
    return {id:"boundary-"+index,description:test.field+" = "+value,
      pass:actual.action===expected && !actual.next?.length && !actual.deferred};
  });
  return {pass:results.every(r=>r.pass) && route.rules[0]?.condition?.value===test.boundary,results};
}

export type ModelRole="builder"|"examiner"|"examiner-case"|"repair";

// Only a locally configured executable can be launched. The examiner is given
// the same original evidence in a fresh process, never the candidate or ledger.
export async function generate(role:ModelRole,evidence:Evidence & {record?:Record<string,number>; comparisonFact?:string},root:string,product:string,version:string,attempt:number) {
  const binary=process.env.HARNESS_LOCAL_MODEL_BIN;
  if(!binary || !binary.startsWith("/")) throw Error("An absolute HARNESS_LOCAL_MODEL_BIN path is required");
  const data=JSON.stringify(evidence);
  if(Buffer.byteLength(data)>12000) throw Error("Interview exceeds local model input limit");
  const startedAt=new Date().toISOString();
  const dir=join(root,"model-calls");
  await mkdir(dir,{recursive:true});
  let output:unknown;
  try {
    const text=await new Promise<string>((resolve,reject)=>{
      const child=execFile(binary,[role],{timeout:45000,maxBuffer:16384,encoding:"utf8",
        env:{PATH:"/usr/bin:/bin",HOME:process.env.HOME}},(error,stdout)=>{
          if(error) reject(Error("On-device "+role+" unavailable"));
          else resolve(stdout);
        });
      child.stdin?.on("error",reject);
      child.stdin?.end(data);
    });
    output=JSON.parse(text);
    return output;
  } finally {
    await appendFile(join(dir,product+".jsonl"),JSON.stringify({
      version,attempt,role,record:evidence.record,model:"Apple Foundation Models",startedAt,endedAt:new Date().toISOString(),
      tokensIn:null,tokensOut:null,costUsd:0,output:output??null
    })+"\n",{mode:0o600});
  }
}

export type NumericGenerator=(role:ModelRole,input:Evidence & {record?:Record<string,number>;comparisonFact?:string},attempt:number)=>Promise<unknown>;

// Reconstruct a candidate from individual model decisions on concrete records.
// The cutoff is from the first translation, never from examiner feedback.
export async function repair(original:unknown,evidence:Evidence,ask:NumericGenerator) {
  const first=policy.parse(original);
  const answers:string[]=[];
  for(const value of [first.cutoff+1, first.cutoff-1, first.cutoff]){
    const relation=value===first.cutoff ? "exactly equal to" : value<first.cutoff ? "strictly less than" : "strictly greater than";
    const comparisonFact=first.field+" is "+value+", "+relation+" "+first.cutoff+". Which action applies?";
    const output=await ask("repair",{...evidence,record:{[first.field]:value},comparisonFact},2);
    answers.push(z.object({action:identifier}).strict().parse(output).action);
  }
  const [upper,lower,equal]=answers;
  if(upper===lower || (equal!==upper && equal!==lower)) throw Error("Inconsistent repair decisions");
  return {...first,upper,lower,comparison:equal===upper?">=":">"};
}

export type ConfirmCase=(field:string,value:number,actions:string[])=>Promise<string>;

export async function expectedAction(output:unknown,evidence:Evidence,value:number,confirm?:ConfirmCase){
  const {action,clear}=z.object({action:z.string().min(1),clear:z.boolean()}).strict().parse(output);
  if(clear) return resolveExamAction(action,evidence.actions);
  if(!confirm) throw Error("Unclear examiner case, no staff confirmation available");
  const selected=await confirm(evidence.source,value,Object.keys(evidence.actions).sort());
  if(!Object.hasOwn(evidence.actions,selected)) throw Error("Invalid staff confirmation");
  return selected;
}

// Build expectations only from the original interviews. The caller caches
// this result across retries and never passes it to the builder.
export async function generateExam(evidence:Evidence,ask:NumericGenerator,confirm?:ConfirmCase){
  const boundaryOnly=exam.pick({clear:true,field:true,boundary:true});
  const test=boundaryOnly.parse(await ask("examiner",evidence,1));
  if(test.field!==evidence.source ||
    !evidence.interviews.some(reply=>reply.match(/\b\d+\b/g)?.includes(String(test.boundary))))
    throw Error("Examiner boundary lacks interview evidence");
  const actions:string[]=[];
  for(const delta of [-1,0,1]){
    const value=test.boundary+delta;
    const comparisonFact=value+" is "+(delta<0?"less than":delta>0?"greater than":"equal to")+" "+test.boundary+".";
    const output=await ask("examiner-case",{...evidence,record:{[test.field]:value},comparisonFact},1);
    actions.push(await expectedAction(output,evidence,value,confirm));
  }
  return exam.parse({...test,below:actions[0],equal:actions[1],above:actions[2]});
}

// Some model versions return the full advertised service title. Only a
// unique exact match across names and titles identifies a single operation.
export function resolveExamAction(value:string,actions:Record<string,string>){
  const matches=Object.entries(actions).filter(([id,title])=>value===id || value===title);
  if(matches.length!==1) throw Error("Unknown or ambiguous examiner action");
  return identifier.parse(matches[0]![0]);
}
