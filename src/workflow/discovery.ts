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
  "Compare current answers for conflicting instructions, stale or uncertain advice and ambiguous terms.",
  "Ask each conflicting source to verify the disputed action against current authority. Name the disputed topic and alternatives.",
  "Follow referrals. Each follow-up must request a full replacement statement of their current rules.",
  'Only when all conflicts are resolved and every event is covered return {"ready":true,"questions":[]}.',
  "Never invent answers. Ask at most one question per person in a round."
].join(" ");

export const reviewPrompt = [
  'Assess the current staff replies. If consistent and sufficient, return exactly {"ready":true,"questions":[]}.',
  'Require only event coverage, read operations, decision conditions and ordered actions including waits.',
  'An operation name is its exact ID. "flag is true" specifies a Boolean field. Otherwise is the fallback.',
  'Do not request implementation details, IDs of records, extra fields, error handling or reconfirmation of explicit rules.',
  'Only for a concrete gap, uncertainty or contradiction, return {"ready":false,"questions":[{"person":"staff ID","question":"targeted follow-up"}]}.',
  'Ask each side of a conflict about the disputed action. Request a complete replacement statement from each.',
  'Do not ask any staff member more than one question per round.'
].join(" ");

const uncertain=/\b(unsure|uncertain|not sure|cannot confirm|don't know|outdated|might be|i think)\b/i;
const roundSchema=z.object({
  ready:z.boolean(),
  questions:z.array(z.object({person:z.string(),question:z.string().trim().min(5).max(1400)}).strict()).max(60)
}).strict();

export async function adaptiveInterviews(people:{id:string;role:string}[],
  generate:(current:{person:string;reply:string}[],round:number)=>Promise<unknown>,
  ask:(index:number,question:string,followup:boolean)=>Promise<string>){
  const answers=new Map<string,string>();
  const seen=new Set<string>();
  const maxRounds=Math.min(61,people.length+5);
  for(let round=1;round<=maxRounds;round++){
    const current=Array.from(answers,([person,reply])=>({person,reply}));
    const {ready,questions}=roundSchema.parse(await generate(current,round));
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
      answers.set(person,reply);
    }
  }
  throw Error("Unresolved interview");
}
