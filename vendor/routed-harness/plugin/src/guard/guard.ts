// Guardrails: the last check before acting. Pure logic. Applied AFTER the router, so no engine or policy bug can skip them.
import type { Decision } from "../types.ts";
import { rank } from "../types.ts";
import { MODELS } from "../pricing/prices.ts";

export interface GuardConfig {
  allowed: Set<string>;   // models the plugin may switch to
  budget: number;         // dollars per task (list prices); above it, no step UP in model or effort
  failsafe: string;       // config A's model
}
export interface GuardInput { current: string; spent: number }

const tierOf = (id: string) => (MODELS[id] ? rank(MODELS[id].tier) : -1);

export function guard(d: Decision, g: GuardInput, cfg: GuardConfig): Decision {
  const stay = (rule: string): Decision => ({ ...d, action: "stay", model: g.current, rule: `${rule} (wanted ${d.action}:${d.model}, ${d.rule})` });
  if (d.action === "switch" && !cfg.allowed.has(d.model)) {
    if (cfg.allowed.has(g.current)) return stay("guard:not_allowed");
    return { ...d, action: "switch", model: cfg.failsafe, rule: `guard:not_allowed->failsafe (${d.rule})` };
  }
  if (g.spent >= cfg.budget) {
    if (d.action === "effort") return stay("guard:budget");
    if (d.action === "switch" && tierOf(d.model) > tierOf(g.current)) return stay("guard:budget");
  }
  return d;
}
