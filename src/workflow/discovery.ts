// Template-based discovery for orders without suggested interview questions.
// No model-generated code executes here. Only staff replies become policy evidence.
export function openingQuestion(role:string,events:string[],tools:string[]){
  return ("As "+role+", which rules do you own for "+events.join(", ")+
    "? Identify the authoritative lookup and exact field names, safety exceptions, "+
    "thresholds including equality, ordered actions and pending approvals. "+
    "Which rules changed? Available operations include "+tools.slice(0,18).join(", ")+".").slice(0,1400);
}

const comparison=/\b([a-z_]\w*)\s*(>=|<=|>|<|=|is at least|is at most|is less than|is greater than|is above|is below|exceeds|is)\s*(-?\d+)\b/gi;
function limits(reply:string){
  const aliases:Record<string,string>={"is at least":">=","is at most":"<=","is less than":"<","is greater than":">","is above":">","is below":"<",exceeds:">",is:"="};
  return [...reply.matchAll(comparison)].map(m=>({
    field:m[1]!.toLowerCase(),test:(aliases[m[2]!.toLowerCase()]??m[2])+m[3]
  }));
}
export async function reconcileInterviews(initial:string[],ask:(index:number,question:string)=>Promise<string>){
  const replies=[...initial];
  const fields=new Map<string,Map<number,Set<string>>>();
  initial.forEach((reply,index)=>{
    for(const {field,test} of limits(reply)){
      const people=fields.get(field)??new Map<number,Set<string>>();
      const tests=people.get(index)??new Set<string>();
      tests.add(test);
      people.set(index,tests);
      fields.set(field,people);
    }
  });
  for(const [field,people] of fields){
    const values=[...new Set([...people.values()].flatMap(t=>[...t]))];
    if(people.size<2 || values.length<2)continue;
    const question="Please recheck the current policy for "+field+". Conflicting comparisons were "+
      values.join(" and ")+". Which exact comparison applies now, including equality? Restate all current rules you own.";
    for(const index of people.keys())replies[index]=await ask(index,question);
  }
  // Later follow-ups can revise earlier claims. Validate the final set together.
  for(const [field,people] of fields){
    if(people.size<2)continue;
    const confirmed=[...people.keys()].map(i=>limits(replies[i]!).filter(x=>x.field===field).map(x=>x.test).sort().join(","));
    if(!confirmed[0] || new Set(confirmed).size!==1)throw Error("Unresolved staff conflict for "+field);
  }
  return [...new Set(replies)];
}

import { z } from "zod";

export const interviewPrompt = [
  "Interview staff to discover the current operating policy. Output only JSON",
  '{"ready":false,"questions":[{"person":"staff ID","question":"specific question"}]}.',
  "Ask ONLY the people in unasked. Include every unasked ID once, with a tailored question about their own events and responsibilities.",
  "Discover exact lookup IDs, fields, exceptions, ordered writes, pending states, callback prerequisites and both approval outcomes.",
  "Put the whole question in the question field. No other keys. Keep it short."
].join(" ");

export const conflictPrompt = [
  'Compare staff answers for contradictory instructions, uncertain advice and disputed terminology.',
  'Write ONE short question for the whole team naming the exact disagreement and both possible outcomes.',
  'Ask them to verify against current authority and restate their complete rules. If consistent ask them to confirm the action sequence.',
  'Return only JSON {"question":"your question"}.'
].join(" ");

export const reviewPrompt = [
  'Summarize the combined decision table as public business rules, one row per outcome.',
  'Return JSON {"assessment":"concise rules or a concrete contradiction","consistent":true}.',
  'A terminal override ends that case. Apply subsequent rules only to remaining cases.',
  'Example: A says locked accounts must stop and this overrides all fees. B says after the lock check charge when unpaid, otherwise continue.',
  'Output {"assessment":"Locked: stop. Unlocked and unpaid: charge. Unlocked and paid: continue.","consistent":true}.',
  'If instead B explicitly requires charging locked accounts despite the stop, output {"assessment":"Locked and unpaid: A requires stop, B requires charge despite lock.","consistent":false}.',
  'Use only the supplied evidence. Mark false if a required event lacks instructions or uncertainty remains.'
].join(" ");

export function interviewRound(mode:"open"|"verify"|"review",ids:string[],output:unknown){
  if(mode==="open")return roundSchema.parse(output);
  if(mode==="verify"){
    const {question}=z.strictObject({question:z.string().trim().min(5).max(1400)}).parse(output);
    return {ready:false,questions:ids.map(person=>({person,question}))};
  }
  const review=z.strictObject({assessment:z.string().trim().min(5).max(1800),consistent:z.boolean()}).parse(output);
  if(!review.consistent)throw Error("Unresolved staff conflict");
  return {ready:true,questions:[]};
}

const uncertain=/\b(unsure|uncertain|not sure|cannot confirm|don't know|outdated|might be|i think)\b/i;
export const roundSchema=z.object({
  ready:z.boolean(),
  questions:z.array(z.object({person:z.string(),question:z.string().trim().min(5).max(1400)}).strict()).max(60)
}).strict();

export async function adaptiveInterviews(people:{id:string;role:string}[],
  generate:(current:{person:string;reply:string}[],round:number,mode:"open"|"verify"|"review")=>Promise<unknown>,
  ask:(index:number,question:string,followup:boolean)=>Promise<string>){
  const answers=new Map<string,string>();
  const seen=new Set<string>();
  const verified=new Set<string>();
  const maxRounds=Math.min(61,people.length+5);
  for(let round=1;round<=maxRounds;round++){
    const current=Array.from(answers,([person,reply])=>({person,reply}));
    const mode=answers.size<people.length?"open":verified.size<people.length?"verify":"review";
    const {ready,questions}=roundSchema.parse(await generate(current,round,mode));
    if(ready){
      if(questions.length || answers.size!==people.length ||
        current.some(({reply})=>!reply.trim() || uncertain.test(reply)))
        throw Error("Unconfirmed staff policy");
      return people.map(p=>answers.get(p.id)!);
    }
    if(!questions.length || round===maxRounds || seen.size+questions.length>60 ||
      new Set(questions.map(q=>q.person)).size!==questions.length)throw Error("Incomplete interview round");
    for(const {person,question} of questions){
      const index=people.findIndex(p=>p.id===person);
      const key=JSON.stringify([person,question.toLowerCase()]);
      if(index<0 || seen.has(key))throw Error("Invalid or repeated interview question");
      seen.add(key);
      const reply=await ask(index,question,answers.has(person));
      if(answers.get(person)===reply && uncertain.test(reply))throw Error("Unconfirmed staff policy");
      if(answers.has(person))verified.add(person);
      answers.set(person,reply);
    }
  }
  throw Error("Unresolved interview");
}
