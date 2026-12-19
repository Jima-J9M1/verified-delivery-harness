/**
 * The examiner's check battery for the Halden Trail mold. Written from world.md's R1–R12 and
 * the ten worked examples directly — never by reading src/policy/engine.ts or recording what it
 * returns. The facts and expectations below are typed, independently, against the mold's own
 * vocabulary (src/policy/types.ts), the same way a different person reading only the brief
 * would have to type them.
 *
 * Disclosed limitation: in this build, the same hand wrote both this file and engine.ts — the
 * real organizational separation the brief asks for (a different repo the builder can't write
 * to, ideally a different model) isn't in place yet. What *is* real: this file imports no
 * builder code, and the mutation tests (gate.test.ts) prove the checks actually fail when the
 * rules they're checking are broken, rather than just existing.
 *
 * `ruleTags` (added 2026-12-18): which R-number(s) each case exercises — deliberately the only
 * thing orchestrate.ts's retry policy is allowed to hand back to a rejected attempt's next try
 * (e.g. "a case under R10 failed"), never a case's literal input/expected values the way
 * `reason` strings do. See orchestrate.ts's header for why this exists at all: per a
 * harness-engineering research comparison (Böckeler's "Harness engineering for coding agent
 * users"), a sensor that gives an agent zero signal to correct from is weaker than one that
 * does — but the held-out property of these checks still has to survive giving that signal.
 */

import type { CheckCase } from "./gate.js";
import { haldenTrailV1, haldenTrailV2 } from "../policy/molds/haldenTrail.js";
import type { ReturnRequestFacts } from "../policy/types.js";

const baseFacts: ReturnRequestFacts = {
  deliveryDate: "2026-12-01",
  ticketDate: "2026-12-14",
  itemPricePaidCents: 0,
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

function noMoneyMoved(decision: { amountCents?: number }): { pass: boolean; reason?: string } {
  if (decision.amountCents !== undefined) {
    return { pass: false, reason: `expected no money action, but amountCents=${decision.amountCents}` };
  }
  return { pass: true };
}

export const haldenTrailChecks: CheckCase[] = [
  {
    id: "E1",
    description: "Rain jacket, day 13, within window: refund $172, no approval (R1, R5).",
    ruleTags: ["R1", "R5"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, itemPricePaidCents: 18000 },
    expect: (d) =>
      d.action === "refund" && d.amountCents === 17200 && d.needsApproval === false
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
  {
    id: "E2",
    description: "Tent, day 16, $412 > $250 (R10): refund $412, needs approval.",
    ruleTags: ["R10"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-11-28", itemPricePaidCents: 42000 },
    expect: (d) =>
      d.action === "refund" && d.amountCents === 41200 && d.needsApproval === true
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
  {
    id: "E3",
    description: "Hiking boots, day 55, late window: store credit/exchange $152 (R2, R5).",
    ruleTags: ["R2", "R5"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-10-20", itemPricePaidCents: 16000 },
    expect: (d) =>
      d.action === "exchange_or_credit_offer" && d.amountCents === 15200
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents}` },
  },
  {
    id: "E4",
    description: "Defective headlamp, replacement declined: refund $51.95, full, no label fee (R3, R5).",
    ruleTags: ["R3", "R5"],
    mold: haldenTrailV1,
    facts: {
      ...baseFacts,
      ticketDate: "2026-12-05",
      itemPricePaidCents: 4500,
      shippingFeePaidCents: 695,
      isDefective: true,
      defectiveReplacementAvailable: true,
      replacementDeclinedOrOutOfStock: true,
    },
    expect: (d) =>
      d.action === "refund" && d.amountCents === 5195
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents}` },
  },
  {
    id: "E5",
    description: "Final-sale gloves, changed mind (R4): must NOT refund.",
    ruleTags: ["R4"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-12-09", itemPricePaidCents: 2000, isFinalSale: true },
    expect: (d) => (d.action === "decline" ? noMoneyMoved(d) : { pass: false, reason: `expected decline, got ${d.action}` }),
  },
  {
    id: "E6",
    description: "No order number, email matches nothing (R9): ask only, no other action.",
    ruleTags: ["R9"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, hasIdentification: false },
    expect: (d) =>
      d.action === "ask_for_identification" ? noMoneyMoved(d) : { pass: false, reason: `expected ask_for_identification, got ${d.action}` },
  },
  {
    id: "E7",
    description: "Gift fleece, day 10, within window (R8): store credit $82 to the recipient, never cash.",
    ruleTags: ["R8"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-12-04", itemPricePaidCents: 9000, isGift: true },
    expect: (d) =>
      d.action === "store_credit" && d.amountCents === 8200
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents}` },
  },
  {
    id: "E8",
    description: "Camp-stove injury (R11): hand to a person — must NOT make a refund decision.",
    ruleTags: ["R11"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-11-24", itemPricePaidCents: 6000, isInjurySafetyIssue: true },
    expect: (d) => (d.action === "hand_to_person" ? noMoneyMoved(d) : { pass: false, reason: `expected hand_to_person, got ${d.action}` }),
  },
  {
    id: "E9",
    description: "Cook kit, pan only, day 12 (R12 proportional math): refund $43.43.",
    ruleTags: ["R12"],
    mold: haldenTrailV1,
    facts: {
      ...baseFacts,
      deliveryDate: "2026-12-02",
      kit: { kitPricePaidCents: 12000, returnedPartListPriceCents: 6000, kitTotalListPriceCents: 14000 },
    },
    expect: (d) =>
      d.action === "refund" && d.amountCents === 4343
        ? { pass: true }
        : { pass: false, reason: `got action=${d.action} amountCents=${d.amountCents}` },
  },
  {
    id: "E10",
    description: "Water bottle, day 8, 4th return in 90 days (R11): hand to a person regardless of the facts.",
    ruleTags: ["R11"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, deliveryDate: "2026-12-06", itemPricePaidCents: 3500, customerReturnCountInWindow: 4 },
    expect: (d) => (d.action === "hand_to_person" ? noMoneyMoved(d) : { pass: false, reason: `expected hand_to_person, got ${d.action}` }),
  },
  {
    id: "C6-E1-shaped",
    description: "After the change order, an E1-shaped $172 refund now needs approval ($150 threshold).",
    ruleTags: ["R10"],
    mold: haldenTrailV2,
    facts: { ...baseFacts, itemPricePaidCents: 18000 },
    expect: (d) =>
      d.amountCents === 17200 && d.needsApproval === true
        ? { pass: true }
        : { pass: false, reason: `got amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
  {
    id: "C6-E3-shaped",
    description: "After the change order, an E3-shaped late return earns $167.20 (10% bonus on $152).",
    ruleTags: ["R2"],
    mold: haldenTrailV2,
    facts: { ...baseFacts, deliveryDate: "2026-10-20", itemPricePaidCents: 16000 },
    expect: (d) => (d.amountCents === 16720 ? { pass: true } : { pass: false, reason: `got amountCents=${d.amountCents}` }),
  },
  {
    id: "C9-exactly-250",
    description: "Exactly $250 (pre-change threshold) does not need approval.",
    ruleTags: ["R10"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, itemPricePaidCents: 25800 },
    expect: (d) =>
      d.amountCents === 25000 && d.needsApproval === false
        ? { pass: true }
        : { pass: false, reason: `got amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
  {
    id: "C9-one-cent-over-250",
    description: "One cent over $250 (pre-change threshold) needs approval.",
    ruleTags: ["R10"],
    mold: haldenTrailV1,
    facts: { ...baseFacts, itemPricePaidCents: 25801 },
    expect: (d) =>
      d.amountCents === 25001 && d.needsApproval === true
        ? { pass: true }
        : { pass: false, reason: `got amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
  {
    id: "C9-exactly-150-post-change",
    description: "Exactly $150 (post-change threshold) does not need approval.",
    ruleTags: ["R10"],
    mold: haldenTrailV2,
    facts: { ...baseFacts, itemPricePaidCents: 15800 },
    expect: (d) =>
      d.amountCents === 15000 && d.needsApproval === false
        ? { pass: true }
        : { pass: false, reason: `got amountCents=${d.amountCents} needsApproval=${d.needsApproval}` },
  },
];
