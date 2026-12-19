import type { Mold, ReturnRequestFacts, Decision } from "./types.js";

// Only for confirmed single-deposit orders. Never infer authorization from
// customer text or issue more than the unpaid balance.
export function decide(mold: Mold, facts: ReturnRequestFacts): Decision {
  const stop = (action: "decline" | "ask_for_identification" | "hand_to_person", reason: string): Decision =>
    ({ action, ruleRefs:[reason], explanation:reason, needsApproval:false });
  if (!facts.hasIdentification) return stop("ask_for_identification","booking_required");
  const age = (Date.parse(facts.ticketDate.slice(0,10)) - Date.parse(facts.deliveryDate.slice(0,10))) / 86400000;
  if (facts.hasOpenPaymentDispute || facts.isInjurySafetyIssue || facts.isLegalThreat ||
      !Number.isInteger(age) || age < 0 || facts.isGift || facts.isIncompleteReturn ||
      !Number.isSafeInteger(facts.itemPricePaidCents) || facts.itemPricePaidCents < 0 ||
      !Number.isSafeInteger(facts.alreadyRefundedCents) || facts.alreadyRefundedCents < 0) {
    return stop("hand_to_person","booking_review");
  }
  if (age > mold.policy.returnWindowDays) return stop("decline","deposit_deadline");
  const amountCents = facts.itemPricePaidCents - facts.alreadyRefundedCents;
  if (amountCents <= 0) return stop("decline","deposit_already_returned");
  return {action:"refund", amountCents, needsApproval:amountCents > mold.money.approvalThresholdCents,
    ruleRefs:["deposit_balance","deposit_approval"], explanation:"Return the remaining deposit to the original payment method."};
}
