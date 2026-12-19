/**
 * The gate: runs a check battery against a candidate implementation and releases it only if
 * every check passes. Design: solution/architecture.md section 4.
 *
 * `Decide` is the shared contract between the builder and the examiner — the mold's own
 * vocabulary (Mold, ReturnRequestFacts, Decision from src/policy/types.ts). Sharing *that* is
 * fine; it's the interface everyone builds against, same as an API spec. What a check case must
 * never do is import src/policy/engine.ts or derive its expected values by calling it — the
 * checks in haldenTrailChecks.ts are written from the mold and the ten worked examples
 * (world.md/test-cases.md), independent of how any candidate happens to implement them.
 */

import type { Decide, Decision, Mold, ReturnRequestFacts } from "../policy/types.js";

export type { Decide };

export interface CheckCase {
  id: string;
  description: string;
  mold: Mold;
  facts: ReturnRequestFacts;
  /** Independently authored per case — asserts only what that case is actually meant to prove. */
  expect: (decision: Decision) => { pass: boolean; reason?: string };
  /** Which mold rule(s) this case exercises (e.g. ["R10"]) — generic enough to hand back to a
   * retry (orchestrate.ts's failedRuleTags) without leaking the case's actual input/expected
   * values the way `reason` does. Optional only so a hand-written CheckCase isn't forced to
   * backfill it; haldenTrailChecks.ts sets it on every real case. */
  ruleTags?: string[];
}

export interface CheckResult {
  id: string;
  description: string;
  pass: boolean;
  reason?: string;
  ruleTags?: string[];
}

export interface GateResult {
  pass: boolean;
  results: CheckResult[];
}

export async function runGate(candidate: Decide, checks: CheckCase[]): Promise<GateResult> {
  const results: CheckResult[] = [];
  for (const check of checks) {
    try {
      const decision = await candidate(check.mold, check.facts);
      const verdict = check.expect(decision);
      results.push({
        id: check.id,
        description: check.description,
        pass: verdict.pass,
        reason: verdict.reason,
        ruleTags: check.ruleTags,
      });
    } catch (error) {
      results.push({
        id: check.id,
        description: check.description,
        pass: false,
        reason: `candidate threw: ${error instanceof Error ? error.message : String(error)}`,
        ruleTags: check.ruleTags,
      });
    }
  }
  return { pass: results.length > 0 && results.every((r) => r.pass), results };
}
