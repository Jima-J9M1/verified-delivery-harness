// OPTIMIZED router: engine suggests -> policy floors -> guard -> price it -> act.
// Step up: effort first, model second. Step down: only when it pays (now, or within the calls left).
import type { Engine, Router, State, Decision, Tier } from "../types.ts";
import { rulesEngine } from "../engines/rules.ts";
import { BY_TIER, info } from "../pricing/prices.ts";
import { POLICY, rank, maxTier, floorFor } from "../policy/policy.ts";
import { estimate, effortCost, isWarm } from "../pricing/estimator.ts";

/** Build the router around any engine. The policy below is the same whichever engine is plugged in. */
export const makeOptimized = (eng: Engine): Router => ({
  name: "optimized",
  engine: eng.name,
  decide(s: State): Decision {
    const engine = eng.suggest(s);
    const curInfo = info(s.model), cur = curInfo.tier;

    // 1. POLICY: floors from file paths, applied after the engine. Ticket text cannot lower them.
    let target: Tier = engine.tier, rule = "engine";
    const floor = floorFor(s.paths);
    if (floor && rank(floor.tier) > rank(target)) { target = floor.tier; rule = floor.rule; }
    // never step DOWN below a floor even if we are above it
    if (floor) target = maxTier(target, floor.tier);

    const stay = (r: string, est = estimate(s, curInfo)): Decision =>
      ({ action: "stay", model: s.model, effort: s.effort, rule: r, engine, estimate: est });

    // 2. STEP UP: raise effort first (keeps the cache, finding F5), switch model only if trouble continues.
    if (rank(target) > rank(cur)) {
      const toInfo = info(BY_TIER[target]);
      const est = { ...estimate(s, curInfo, toInfo), effort: effortCost(s, curInfo, POLICY.extraThinkingTokens) };
      if (rule.startsWith("floor:")) // a floor violation is fixed at once, no effort detour
        return { action: "switch", model: toInfo.id, effort: s.effort, rule, engine, estimate: est };
      if (s.effort !== "high" && s.failuresSinceEffortRaise === null)
        return { action: "effort", model: s.model, effort: "high", rule: "step_up:effort_first", engine, estimate: est };
      if ((s.failuresSinceEffortRaise ?? 0) >= POLICY.effortGraceCalls)
        return { action: "switch", model: toInfo.id, effort: s.effort, rule: "step_up:effort_did_not_help", engine, estimate: est };
      return stay("step_up:waiting_on_effort", est);
    }

    // 3. Same tier: nothing to do (effort step-down could go here).
    if (rank(target) === rank(cur)) return stay(rule === "engine" ? "no_change" : rule);

    // 4. STEP DOWN: guard against flip-flopping, then price it.
    const toInfo = info(BY_TIER[target]);
    const est = estimate(s, curInfo, toInfo);
    const coldMoment = s.compacted || !isWarm(s, curInfo);
    if (s.callsSinceSwitch < POLICY.minCallsBetweenSwitches && !coldMoment) return stay("guard:min_calls_between_switches", est);
    const sw = { action: "switch" as const, model: toInfo.id, effort: s.effort, engine, estimate: est };
    if ((est.switch ?? Infinity) <= est.stay) return { ...sw, rule: coldMoment ? "step_down:cold_moment" : "step_down:pays_now" };
    if ((est.paybackCalls ?? Infinity) <= s.expectedRemainingCalls) return { ...sw, rule: "step_down:payback_within_remaining" };
    return stay("no_switch:payback_too_long", est);
  },
});

export const optimized = makeOptimized(rulesEngine);
