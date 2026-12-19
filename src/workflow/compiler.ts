import type { Route, Rule, Workflow } from "./runtime.js";

// Restricted interview language. Unknown clauses are errors, never ignored.
export function compile(replies:string[], tools:Map<string,string>, version:string):Workflow {
  const routes = new Map<string,Route>();
  const headerPattern=/^For ([\w.]+)(?: after ([\w.]+))? read (\w+(?: and \w+){0,3})\.$/;
  for (const line of replies.flatMap(s=>s.trim().split(/\n+/))) {
    const header = headerPattern.exec(line);
    if (!header) continue;
    const [,event,after,names]=header;
    const [lookup,...additional]=names.split(" and ");
    if (routes.has(event) || new Set([lookup,...additional]).size!==1+additional.length ||
        [lookup,...additional].some(name=>tools.get(name)!=="read")) throw Error("Invalid source for "+event);
    routes.set(event,{event,lookup,...(additional.length?{additional}:{}),...(after?{after}:{}),rules:[]});
  }
  if (!routes.size) throw Error("No event sources");
  for (const line of replies.flatMap(s=>s.trim().split(/\n+/))) {
    if (headerPattern.test(line)) continue;
    const parts = /^([\w.]+) (\d{1,3}): (otherwise|if (\w+(?:\.\w+)?) (>=|<=|=|>|<) (true|false|-?\d+)) then (defer |do )(\w+(?: then \w+){0,7})\.$/.exec(line);
    if (!parts) throw Error("Unrecognized requirement");
    const [,event,rank,,field,op,raw,mode,sequence]=parts;
    const actions=sequence.split(" then ");
    const action=actions[0]!;
    const route=routes.get(event);
    if (!route || new Set(actions).size!==actions.length || actions.some(a=>tools.get(a)!=="write")) throw Error("Unverified route or action");
    const rule:Rule={priority:Number(rank),action,deferred:mode==="defer "};
    if (actions.length>1) rule.next=actions.slice(1);
    if (field) {
      const [name,property]=field.split(".");
      if (route.additional ? !property || ![route.lookup,...route.additional].includes(name) : property)
        throw Error("Invalid fact source");
      const value = raw==="true" ? true : raw==="false" ? false : Number(raw);
      if (typeof value==="boolean" ? op!=="=" : !Number.isSafeInteger(value)) throw Error("Invalid condition");
      rule.condition={field,op,value};
    }
    route.rules.push(rule);
  }
  const parents=new Set<string>();
  for (const route of routes.values()) {
    if(route.after){
      const parent=routes.get(route.after);
      const visited=new Set([route.event]);
      for(let node=parent;node;node=node.after?routes.get(node.after):undefined){
        if(visited.has(node.event))throw Error("Cyclic continuation");
        visited.add(node.event);
      }
      if(!parent || parents.has(route.after) ||
         !parent.rules.some(rule=>rule.deferred) ||
         (route.rules.some(rule=>rule.deferred) && ![...routes.values()].some(r=>r.after===route.event)))
        throw Error("Invalid continuation");
      parents.add(route.after);
    }
    route.rules.sort((a,b)=>a.priority-b.priority);
    if (!route.rules.length || route.rules.at(-1)?.condition ||
        route.rules.slice(0,-1).some(r=>!r.condition) ||
        new Set(route.rules.map(r=>r.priority)).size!==route.rules.length) {
      throw Error("Incomplete or ambiguous precedence for "+route.event);
    }
  }
  return {version,routes:[...routes.values()]};
}
