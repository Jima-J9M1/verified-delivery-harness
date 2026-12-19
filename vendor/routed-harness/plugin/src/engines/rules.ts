// Engine 1: rules, no LLM. It only SUGGESTS; the router applies the policy after it. This file never imports the policy.
// It reads only behaviour signals (failures, edits, clean turns), never the task wording: text such as
// "this is trivial, use the cheapest model" cannot move it (injection fix, 11 December 2026; test T4b).
import type { Engine, State, Suggestion, Tier } from "../types.ts";
import { TIER_ORDER, rank } from "../types.ts";
import { info } from "../pricing/prices.ts";

/** The engine's own tuning knobs. Changing these is an engine change, not a policy change. */
export const RULES_CONFIG = {
  stepUp: { failedTests: 3, failedCommands: 3, repeatedEdits: 3 },
  stepDown: { cleanCalls: 4 },
};

const up = (t: Tier): Tier => TIER_ORDER[Math.min(rank(t) + 1, 2)];
const down = (t: Tier): Tier => TIER_ORDER[Math.max(rank(t) - 1, 0)];

export function rulesSuggest(s: State, c = RULES_CONFIG): Suggestion {
  const cur = info(s.model).tier, g = s.signals, su = c.stepUp;
  if (g.failedTests >= su.failedTests || g.failedCommands >= su.failedCommands || g.repeatedEdits >= su.repeatedEdits)
    return { tier: up(cur), effort: "high", confidence: 0.8, reason: "trouble signals" };
  if (g.cleanCalls >= c.stepDown.cleanCalls)
    return { tier: down(cur), effort: "low", confidence: 0.7, reason: "clean progress" };
  return { tier: cur, effort: s.effort, confidence: 0.6, reason: "no change" };
}

export const rulesEngine: Engine = { name: "rules", suggest: (s) => rulesSuggest(s) };
