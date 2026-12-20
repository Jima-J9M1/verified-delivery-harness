export class MissingEvidence extends Error {
  constructor(readonly event:string,readonly field:string,readonly value:number|boolean){
    super("Condition lacks interview evidence for "+event+" field "+field+". Use the exact lookup field named by staff.");
  }
}

// A clarification may supply a literal identifier, never an executable rule.
export async function clarifyIdentifier(error:MissingEvidence,ask:(q:string)=>Promise<string[]>){
  const answers=await ask("For "+error.event+" which exact lookup field is tested at "+error.value+
    '? Reply "Field: exact_key" or "Unsure".');
  const fields=new Set<string>();
  for(const answer of answers){
    const match=/^Field: ([a-zA-Z_]\w*(?:\.\w+)?)\.?$/.exec(answer.trim());
    if(match)fields.add(match[1]);
    else if(!/^Unsure\.?$/i.test(answer.trim()))return;
  }
  if(fields.size!==1)return;
  return "For "+error.event+" the confirmed field at "+error.value+" is "+[...fields][0]+".";
}

// Require independent agreement on the whole action sequence, even at equality.
// Neither the candidate nor its outputs are passed to the respondents.
export async function confirmBoundary(event:string,field:string,value:number,
  ask:(q:string)=>Promise<string[]>,allowed:Set<string>){
  const answers=await ask("For "+event+" at exactly "+field+" = "+value+
    ', what ordered writes occur? Reply "Final: action_id then action_id" or "Pending: action_id" or "Unsure".');
  const confirmed=new Set<string>();
  for(const answer of answers){
    const match=/^(Final|Pending): (\w+(?: then \w+)*)\.?$/.exec(answer.trim());
    if(!match)return;
    const actions=match[2].split(" then ");
    if(actions.some(a=>!allowed.has(a)) || actions.length>8)return;
    confirmed.add(JSON.stringify({actions,deferred:match[1]==="Pending"}));
  }
  if(confirmed.size!==1 || answers.length<2)return;
  return JSON.parse([...confirmed][0]) as {actions:string[];deferred:boolean};
}
