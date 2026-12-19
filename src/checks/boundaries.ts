import type { CheckCase } from "./gate.js";
import type { Mold, ReturnRequestFacts } from "../policy/types.js";

// Independent boundary examples derived from the approved terms, without
// importing any implementation of the decision function.
export function boundaryChecks(mold: Mold, deposit = false): CheckCase[] {
  const days = mold.policy.returnWindowDays;
  const limit = mold.money.approvalThresholdCents;
  const fee = mold.money.labelFeeCents;
  const facts: ReturnRequestFacts = {
    deliveryDate: "2026-03-01", ticketDate: "2026-03-02",
    itemPricePaidCents: limit + fee, shippingFeePaidCents: 0, alreadyRefundedCents: 0,
    isFinalSale: false, isDefective: false, defectiveReplacementAvailable: false,
    replacementDeclinedOrOutOfStock: false, isSellerError: false, isIncompleteReturn: false,
    isGift: false, hasIdentification: true, isInjurySafetyIssue: false,
    isLegalThreat: false, hasOpenPaymentDispute: false, customerReturnCountInWindow: 0,
  };
  const date = (day: number) => new Date(Date.UTC(2026,2,1 + day)).toISOString().slice(0,10);
  const check = (id: string, patch: Partial<ReturnRequestFacts>, expect: CheckCase["expect"]): CheckCase =>
    ({ id, description: id, ruleTags: [id], mold, facts: {...facts, ...patch}, expect });
  return [
    check("last-eligible-day", {ticketDate: date(days)}, d => ({
      pass: d.action === "refund" && !d.needsApproval && d.amountCents === limit })),
    check("late", {ticketDate: date(days + 1)}, d => ({
      pass: deposit ? d.action === "decline" : ["exchange_or_credit_offer","decline"].includes(d.action) })),
    check("approval", {itemPricePaidCents: limit + fee + 1}, d => ({
      pass: d.action === "refund" && d.needsApproval && d.amountCents === limit + 1 })),
    check("dispute", {hasOpenPaymentDispute:true}, d => ({pass:d.action === "hand_to_person"})),
    check("identity", {hasIdentification:false}, d => ({pass:d.action === "ask_for_identification"})),
    check("remaining", {alreadyRefundedCents:limit + fee - 1}, d => ({
      pass:d.action === "refund" && d.amountCents === 1 && !d.needsApproval })),
  ];
}
