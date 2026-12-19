// /route: the latest decisions in plain words, for the engineer. Pure function of a decision record.
export interface DecisionRecord {
  call: number; action: string; from: string; to: string; rule: string; effort: string;
  engine: { tier: string; reason: string };
  estimate?: { stay?: number; switch?: number; paybackCalls?: number; warm?: boolean };
}

const short = (id: string) => id.split("/").pop() ?? id;
const usd = (x?: number) => (x === undefined ? "?" : `$${x.toFixed(5)}`);

const WHY: Record<string, string> = {
  no_change: "the engine saw no reason to change",
  "step_down:pays_now": "the work was going well and switching was already cheaper than staying",
  "step_down:cold_moment": "the cache was cold (idle or compacted), so switching cost almost nothing extra",
  "step_down:payback_within_remaining": "the work was going well; switching costs more now but pays back within the calls left",
  "no_switch:payback_too_long": "a cheaper model was suggested, but the switch would not pay back before the task ends",
  "step_up:effort_first": "it was stuck, so it raised effort first (keeps the cache) before trying a stronger model",
  "step_up:waiting_on_effort": "it was still stuck, but effort was raised recently; it gives effort a few calls to work",
  "step_up:effort_did_not_help": "more effort did not help, so it moved to a stronger model",
  "guard:min_calls_between_switches": "it switched only recently; switching again so soon would waste the cache",
  "guard:not_allowed": "the suggested model is not on the allowed list",
  "guard:budget": "the task reached its budget, so no step up was allowed",
  failsafe: "the router could not decide, so it fell back to config A's model",
};

export function explain(d: DecisionRecord): string {
  const key = d.rule.split(" ")[0];
  const why = key.startsWith("floor:")
    ? `the files touched include ${key.slice(6)}, which has a minimum tier in the policy`
    : WHY[key] ?? WHY[key.replace(/->.*/, "")] ?? `rule ${key}`;
  const what = d.action === "switch" ? `switched ${short(d.from)} -> ${short(d.to)}`
    : d.action === "effort" ? `raised effort to ${d.effort} on ${short(d.from)}`
    : `stayed on ${short(d.from)}`;
  const money = d.estimate?.switch !== undefined
    ? ` Next call: staying ${usd(d.estimate.stay)}, switching ${usd(d.estimate.switch)}${d.estimate.warm === false ? " (cache cold)" : ""}.`
    : "";
  return `Call ${d.call}: ${what}, because ${why}. Engine suggested ${d.engine.tier} (${d.engine.reason}).${money}`;
}
