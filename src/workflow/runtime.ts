// Pure interpreter. No access to network, customer instructions, or secrets.
export interface Rule {
  priority: number;
  condition?: {field:string; op:string; value:number|boolean};
  action: string;
  next?: string[];
  deferred: boolean;
}
export interface Route { args?:import("./interviews.js").Arguments; event:string; lookup:string; additional?:string[]; after?:string; rules:Rule[] }
export interface Workflow { bindings?: Record<string,import("./interviews.js").Binding>; version:string; routes:Route[] }

export function decide(plan:Workflow, event:string, facts:Record<string,unknown>): Rule {
  const route = plan.routes.find(r=>r.event===event);
  if (!route) throw Error("Unsupported event");
  for (const rule of route.rules) {
    const c = rule.condition;
    if (!c) return rule;
    const actual = facts[c.field];
    if (!Object.hasOwn(facts,c.field) || typeof actual !== typeof c.value) throw Error("Missing or invalid "+c.field);
    if (c.op==="=" && actual===c.value) return rule;
    if (typeof actual==="number" && typeof c.value==="number") {
      if (!Number.isFinite(actual)) throw Error("Invalid numeric fact");
      if ((c.op===">=" && actual>=c.value) || (c.op===">" && actual>c.value) ||
          (c.op==="<=" && actual<=c.value) || (c.op==="<" && actual<c.value)) return rule;
    }
  }
  throw Error("No matching rule");
}
