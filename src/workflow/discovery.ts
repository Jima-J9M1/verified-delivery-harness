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
