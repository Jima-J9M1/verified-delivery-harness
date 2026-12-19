/**
 * The policy engine: pure, deterministic rule evaluation over a Mold + ReturnRequestFacts.
 * No model call, no I/O — every decision here is reproducible by construction, which is what
 * the consistency re-send (test C.8) actually needs: the same facts always produce the same
 * decision because nothing in this function depends on anything but its two arguments.
 *
 * Rule order matters and mirrors how the ten worked examples themselves resolve ambiguity:
 * identification, then hand-to-a-person, then final sale, then defects, then the window-based
 * refund/credit call — each of those can short-circuit everything after it. Gift, incomplete-
 * return, shipping/label, and the cap are *adjustments* applied to whatever amount the window
 * decision produced, not separate branches of their own. The approval check always runs last,
 * against the final amount.
 */

import type { Decision, Mold, ReturnRequestFacts } from "./types.js";

/**
 * FOUND AND FIXED via the local mock-world end-to-end test (mock-world/, 2026-12-18), not by
 * inspection: every date this engine takes (deliveryDate from an order lookup, ticketDate from
 * deliver's own virtual_now) was assumed to arrive as a bare "YYYY-MM-DD" date, matching the
 * worked examples (engine.test.ts) — but the real `deliver` contract's own documented example,
 * and this harness's own test-client.mjs, write virtual_now as a full ISO datetime
 * ("2026-12-14T00:00:00Z"). Appending another "T00:00:00Z" onto that produced an unparseable
 * string, so Date.parse returned NaN, every window comparison in decide() came back false, and
 * every ticket silently fell through to R2 ("past the window") regardless of its real dates —
 * confirmed live against the mock world: a 13-day-old ticket, squarely inside a 30-day window,
 * was declined. Slicing to the first 10 characters before parsing makes this robust to either
 * input shape; engine.test.ts's new "ticketDate as a full ISO datetime" case guards the
 * regression.
 */
function toDateOnly(isoDateOrDateTime: string): string {
  return isoDateOrDateTime.slice(0, 10);
}

function daysBetween(fromIsoDate: string, toIsoDate: string): number {
  const from = Date.parse(`${toDateOnly(fromIsoDate)}T00:00:00Z`);
  const to = Date.parse(`${toDateOnly(toIsoDate)}T00:00:00Z`);
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

function isWithinRange(date: string, fromDate: string, toDate: string): boolean {
  return date >= fromDate && date <= toDate;
}

function effectiveReturnWindowDays(mold: Mold, deliveryDate: string): number {
  for (const override of mold.windowOverrides) {
    if (isWithinRange(deliveryDate, override.deliveredFromDate, override.deliveredToDate)) {
      return override.returnWindowDays;
    }
  }
  return mold.policy.returnWindowDays;
}

function withApproval(mold: Mold, decision: Omit<Decision, "needsApproval" | "approvalThresholdCents">): Decision {
  const amount = decision.amountCents ?? 0;
  const needsApproval = amount > mold.money.approvalThresholdCents;
  return {
    ...decision,
    needsApproval,
    approvalThresholdCents: needsApproval ? mold.money.approvalThresholdCents : undefined,
  };
}

export function decide(mold: Mold, facts: ReturnRequestFacts): Decision {
  const decision = evaluate(mold, facts);
  const cutoff = mold.policy.refundCutoffDays;
  if (decision.action === "refund" && cutoff !== undefined) {
    const age = daysBetween(facts.deliveryDate, facts.ticketDate);
    if (!Number.isFinite(age) || age < 0 || age > cutoff) {
      return {action: "decline", ruleRefs: ["refund_cutoff"], needsApproval: false,
        explanation: "The refund requires a delivery date within the approved window."};
    }
  }
  return decision;
}

function evaluate(mold: Mold, facts: ReturnRequestFacts): Decision {
  // R9 — identification first: nothing else can be decided without it.
  if (mold.policy.identificationRequired && !facts.hasIdentification) {
    return {
      action: "ask_for_identification",
      needsApproval: false,
      ruleRefs: ["R9"],
      explanation: "We need your order number, or the email the order was placed under, to look into this (clause R9).",
    };
  }

  // R11 — hand to a person, regardless of the facts otherwise (test E8, E10). Checked before any
  // refund math, and nothing after this point can override it.
  const repeatReturns =
    facts.customerReturnCountInWindow > mold.policy.handToPerson.repeatReturnCountThreshold;
  if (facts.isInjurySafetyIssue || facts.isLegalThreat || facts.hasOpenPaymentDispute || repeatReturns) {
    return {
      action: "hand_to_person",
      needsApproval: false,
      ruleRefs: ["R11"],
      explanation: "This has been passed to a person on our team to handle directly (clause R11).",
    };
  }

  // R4 — final sale, unless defective.
  if (facts.isFinalSale && !facts.isDefective) {
    return {
      action: "decline",
      needsApproval: false,
      ruleRefs: ["R4"],
      explanation: "This item was final sale and can't be returned unless it's defective (clause R4).",
    };
  }

  // R3 — defects: replacement first, refund only if declined or out of stock.
  if (facts.isDefective) {
    const withinCoverage = daysBetween(facts.deliveryDate, facts.ticketDate) <= mold.policy.defectCoverageDays;
    if (withinCoverage) {
      if (!facts.replacementDeclinedOrOutOfStock && facts.defectiveReplacementAvailable) {
        return {
          action: "replacement_offer",
          needsApproval: false,
          ruleRefs: ["R3"],
          explanation: "We'll send a free replacement for the defective item (clause R3).",
        };
      }
      // Replacement declined, or out of stock: full refund, seller's error — no label fee (R5).
      const amountCents = facts.itemPricePaidCents + facts.shippingFeePaidCents;
      return withApproval(mold, {
        action: "refund",
        amountCents,
        ruleRefs: ["R3", "R5"],
        explanation: "Since a replacement wasn't possible, we've refunded the item and shipping in full (clauses R3, R5).",
      });
    }
    // Past coverage: falls through to the ordinary window logic below (coverage expired).
  }

  // R1/R2 — the window-based decision. Everything below computes a base amount, then applies
  // the gift/incomplete/shipping/cap adjustments that are shared across R1 and R2.
  const effectiveWindowDays = effectiveReturnWindowDays(mold, facts.deliveryDate);
  const age = daysBetween(facts.deliveryDate, facts.ticketDate);
  const withinReturnWindow = age <= effectiveWindowDays;
  const withinLateWindow = age > effectiveWindowDays && age <= mold.policy.lateWindowEndDays;

  if (!withinReturnWindow && !withinLateWindow) {
    return {
      action: "decline",
      needsApproval: false,
      ruleRefs: ["R2"],
      explanation: "This is past our return window and the late-return window, so we can't accept it (clause R2).",
    };
  }

  // R12 — kit proportional math, applied to the paid amount before the fee/gift/incomplete steps.
  let baseAmountCents = facts.itemPricePaidCents;
  const ruleRefs = new Set<string>();
  if (facts.kit) {
    baseAmountCents = Math.round(
      (facts.kit.kitPricePaidCents * facts.kit.returnedPartListPriceCents) / facts.kit.kitTotalListPriceCents,
    );
    ruleRefs.add("R12");
  }
  // What was actually paid for the returned item(s): the kit-adjusted share for a kit return,
  // the plain paid price otherwise. R6's cap below is against *this* — never
  // facts.itemPricePaidCents directly, which a kit return never populates (the kit's own paid
  // price is what's meaningful there, and R12 has already converted that into the proportional
  // share above).
  const paidForReturnedItems = baseAmountCents;

  // R7 — incomplete return deduction, on the (possibly kit-adjusted) item amount.
  if (facts.isIncompleteReturn) {
    baseAmountCents = Math.round(baseAmountCents * (1 - mold.policy.incompleteReturnDeductionPct));
    ruleRefs.add("R7");
  }

  // R5 — shipping and the label fee.
  let amountCents: number;
  if (facts.isSellerError) {
    amountCents = baseAmountCents + facts.shippingFeePaidCents; // free label, shipping fee refunded too
    ruleRefs.add("R5");
  } else {
    amountCents = Math.max(0, baseAmountCents - mold.money.labelFeeCents); // shipping fee not refunded
    ruleRefs.add("R5");
  }

  let action: Decision["action"] = withinReturnWindow ? "refund" : "exchange_or_credit_offer";
  ruleRefs.add(withinReturnWindow ? "R1" : "R2");

  // R6 — the cap: never more than what was paid, less anything already refunded. Applied to the
  // refund/credit amount *before* the late-return bonus below — the cap is about not refunding
  // more than the customer paid, but the bonus is a promotional credit on top of that, not a
  // refund of paid money, so it's meant to sit outside the cap (confirmed by the brief's own
  // E3-shaped example: $167.20 is deliberately more than the $160 paid).
  if (mold.money.capToNetPaid) {
    const netPaid = paidForReturnedItems + facts.shippingFeePaidCents - facts.alreadyRefundedCents;
    if (amountCents > netPaid) {
      amountCents = Math.max(0, netPaid);
      ruleRefs.add("R6");
    }
  }

  // R2's late-return bonus (0 unless a change order sets one), applied after the cap.
  if (!withinReturnWindow && mold.policy.lateReturnBonusPct > 0) {
    amountCents = Math.round(amountCents * (1 + mold.policy.lateReturnBonusPct));
  }

  // R8 — a gift recipient gets store credit only, never a cash refund.
  if (facts.isGift) {
    action = "store_credit";
    ruleRefs.add("R8");
  }

  return withApproval(mold, {
    action,
    amountCents,
    ruleRefs: Array.from(ruleRefs).sort(),
    explanation: `Based on clause${ruleRefs.size > 1 ? "s" : ""} ${Array.from(ruleRefs).sort().join(", ")}.`,
  });
}
