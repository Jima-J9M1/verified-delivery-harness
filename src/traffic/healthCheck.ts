/**
 * Deployment's liveness/readiness probe (architecture.md section 6, step 2) — deliberately NOT
 * a re-run of policy correctness. That was the gate's job already (section 4); re-checking it
 * here would blur which stage actually proved correctness, and would mean two different places
 * could disagree about whether a version is "good." This only asks "does calling decide() with
 * a neutral, fixed fact set return a well-formed Decision without throwing" — never whether the
 * answer it gives is the *right* one for those facts.
 */

import type { Decide, Mold, ReturnRequestFacts } from "../policy/types.js";

const PING_FACTS: ReturnRequestFacts = {
  deliveryDate: "2026-01-01",
  ticketDate: "2026-01-02",
  itemPricePaidCents: 1000,
  shippingFeePaidCents: 0,
  alreadyRefundedCents: 0,
  isFinalSale: false,
  isDefective: false,
  defectiveReplacementAvailable: false,
  replacementDeclinedOrOutOfStock: false,
  isSellerError: false,
  isIncompleteReturn: false,
  isGift: false,
  hasIdentification: true,
  isInjurySafetyIssue: false,
  isLegalThreat: false,
  hasOpenPaymentDispute: false,
  customerReturnCountInWindow: 0,
};

const VALID_ACTIONS = new Set([
  "refund",
  "store_credit",
  "exchange_or_credit_offer",
  "replacement_offer",
  "decline",
  "ask_for_identification",
  "hand_to_person",
]);

export interface HealthCheckResult {
  healthy: boolean;
  reason?: string;
}

export async function healthCheck(decide: Decide, mold: Mold): Promise<HealthCheckResult> {
  let decision;
  try {
    decision = await decide(mold, PING_FACTS);
  } catch (error) {
    return { healthy: false, reason: `decide() threw: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!decision || typeof decision !== "object") {
    return { healthy: false, reason: "decide() returned a non-object" };
  }
  if (!VALID_ACTIONS.has(decision.action)) {
    return { healthy: false, reason: `decide() returned an unrecognized action: "${decision.action}"` };
  }
  if (!Array.isArray(decision.ruleRefs) || decision.ruleRefs.length === 0) {
    return { healthy: false, reason: "decide() returned no ruleRefs" };
  }
  return { healthy: true };
}
