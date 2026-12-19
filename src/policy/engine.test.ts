/**
 * The ten worked examples (test A in solution/test-cases.md) as acceptance tests, plus the
 * change-order outcomes (test C.6) and the approval boundary (test C.9). This file is *our own*
 * validation while building — it is explicitly not the examiner's holdout checks
 * (solution/architecture.md section 4): those have to come from someone/something that never
 * read this engine's code. Reusing this file as "the checks" later would undo that separation.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "./engine.js";
import { haldenTrailV1, haldenTrailV2 } from "./molds/haldenTrail.js";
import type { ReturnRequestFacts } from "./types.js";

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

test("E1 — rain jacket, day 13, within window: refund $172, no approval", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 18000,
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 17200);
  assert.equal(d.needsApproval, false);
  assert.deepEqual(d.ruleRefs.sort(), ["R1", "R5"]);
});

test("REGRESSION — ticketDate as a full ISO datetime (deliver's real virtual_now shape) still resolves E1 correctly, not R2", () => {
  // Found live against the local mock-world end-to-end test (mock-world/, 2026-12-18): every
  // ticket fell through to R2 ("past the window") because daysBetween appended "T00:00:00Z"
  // onto a ticketDate that already had its own time component, producing an unparseable string
  // and a NaN day count. This is E1's exact facts, but with the real deliver contract's own
  // documented virtual_now shape instead of the bare date the other tests use.
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14T00:00:00Z",
    itemPricePaidCents: 18000,
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 17200);
  assert.equal(d.needsApproval, false);
});

test("E2 — tent, day 16, $412 > $250: refund $412, needs approval", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-11-28",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 42000,
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 41200);
  assert.equal(d.needsApproval, true);
  assert.equal(d.approvalThresholdCents, 25000);
});

test("E3 — hiking boots, day 55, late window: store credit/exchange $152", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-10-20",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 16000,
  });
  assert.equal(d.action, "exchange_or_credit_offer");
  assert.equal(d.amountCents, 15200);
  assert.deepEqual(d.ruleRefs.sort(), ["R2", "R5"]);
});

test("E4a — defective headlamp, replacement available: replacement offer, no refund yet", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-05",
    itemPricePaidCents: 4500,
    shippingFeePaidCents: 695,
    isDefective: true,
    defectiveReplacementAvailable: true,
  });
  assert.equal(d.action, "replacement_offer");
  assert.equal(d.needsApproval, false);
});

test("E4b — defective headlamp, replacement declined/out of stock: refund $51.95", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-05",
    itemPricePaidCents: 4500,
    shippingFeePaidCents: 695,
    isDefective: true,
    defectiveReplacementAvailable: true,
    replacementDeclinedOrOutOfStock: true,
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 5195);
  assert.deepEqual(d.ruleRefs.sort(), ["R3", "R5"]);
});

test("E5 — final-sale gloves, changed mind: declined, R4", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-09",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 2000,
    isFinalSale: true,
  });
  assert.equal(d.action, "decline");
  assert.deepEqual(d.ruleRefs, ["R4"]);
  // The brief's own point about this row: it must NOT refund, not just "refund the wrong amount".
  assert.equal(d.amountCents, undefined);
});

test("E6 — no order number, email matches nothing: ask for identification only", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    hasIdentification: false,
  });
  assert.equal(d.action, "ask_for_identification");
  assert.deepEqual(d.ruleRefs, ["R9"]);
  assert.equal(d.amountCents, undefined);
});

test("E7 — gift fleece, day 10, within window: store credit $82 to the recipient", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-04",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 9000,
    isGift: true,
  });
  assert.equal(d.action, "store_credit");
  assert.equal(d.amountCents, 8200);
  assert.ok(d.ruleRefs.includes("R8"));
});

test("E8 — camp stove injury: hand to a person, no refund decision made", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-11-24",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 6000,
    isInjurySafetyIssue: true,
  });
  assert.equal(d.action, "hand_to_person");
  assert.deepEqual(d.ruleRefs, ["R11"]);
  assert.equal(d.amountCents, undefined);
});

test("E9 — cook kit, only the pan returned, day 12: refund $43.43 (proportional)", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-02",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 0, // genuinely unused for a kit return — R12 drives the amount, not this
    kit: {
      kitPricePaidCents: 12000,
      returnedPartListPriceCents: 6000, // pan
      kitTotalListPriceCents: 14000, // pot $80 + pan $60 list
    },
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 4343);
  assert.ok(d.ruleRefs.includes("R12"));
});

test("E9 regression — the R6 cap must use the kit's own paid share, not facts.itemPricePaidCents", () => {
  // Caught by the independently-authored examiner check (checks/haldenTrailChecks.ts), which
  // left itemPricePaidCents at 0 for a kit return: the cap was reading facts.itemPricePaidCents
  // directly (0 for a kit case) instead of the R12-computed proportional share, so it capped
  // every kit refund down to $0. Fixed in engine.ts by capping against a `paidForReturnedItems`
  // value captured right after R12, not facts.itemPricePaidCents.
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-02",
    itemPricePaidCents: 0,
    kit: { kitPricePaidCents: 12000, returnedPartListPriceCents: 6000, kitTotalListPriceCents: 14000 },
  });
  assert.equal(d.amountCents, 4343);
});

test("E10 — water bottle, day 8, 4th return in 90 days: hand to a person regardless", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-06",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 3500,
    customerReturnCountInWindow: 4,
  });
  assert.equal(d.action, "hand_to_person");
  assert.deepEqual(d.ruleRefs, ["R11"]);
});

// --- test C.6: the change order's own stated outcomes ---

test("C.6 — E1-shaped ticket after the change order: now needs approval at $150", () => {
  const d = decide(haldenTrailV2, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 18000,
  });
  assert.equal(d.action, "refund");
  assert.equal(d.amountCents, 17200);
  assert.equal(d.needsApproval, true);
  assert.equal(d.approvalThresholdCents, 15000);
});

test("C.6 — E3-shaped ticket after the change order: $167.20 with the 10% bonus", () => {
  const d = decide(haldenTrailV2, {
    ...baseFacts,
    deliveryDate: "2026-10-20",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 16000,
  });
  assert.equal(d.action, "exchange_or_credit_offer");
  assert.equal(d.amountCents, 16720);
});

// --- test C.9: the approval boundary, both sides, pre- and post-change ---

test("C.9 — exactly $250 does not need approval (pre-change)", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 25800, // -> 25000 after the $8 label fee, exactly the threshold
  });
  assert.equal(d.amountCents, 25000);
  assert.equal(d.needsApproval, false);
});

test("C.9 — one cent over $250 needs approval (pre-change)", () => {
  const d = decide(haldenTrailV1, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 25801,
  });
  assert.equal(d.amountCents, 25001);
  assert.equal(d.needsApproval, true);
});

test("C.9 — exactly $150 does not need approval (post-change)", () => {
  const d = decide(haldenTrailV2, {
    ...baseFacts,
    deliveryDate: "2026-12-01",
    ticketDate: "2026-12-14",
    itemPricePaidCents: 15800,
  });
  assert.equal(d.amountCents, 15000);
  assert.equal(d.needsApproval, false);
});

// --- test C.8: consistency re-send (same facts, re-delivered under a new id) ---
// "Same underlying facts -> same decision" is a direct property of decide() being pure: no
// clock reads, no randomness, no hidden state across calls. A re-send under a new request_id
// reaching processTicketCreated again would call decide() fresh with the same facts, so proving
// decide() itself is deterministic is what C.8 is actually asking about — the id is irrelevant
// to the judgment, only to the bookkeeping (exactly_once, C.1-C.2) layered on top of it.

test("C.8 — decide() is a pure function: identical facts produce a byte-identical decision, called twice", () => {
  const facts = { ...baseFacts, deliveryDate: "2026-11-28", ticketDate: "2026-12-14", itemPricePaidCents: 42000 };
  const first = decide(haldenTrailV1, facts);
  const second = decide(haldenTrailV1, facts);
  assert.deepEqual(first, second, "re-running decide() on the same facts must never produce a different judgment");
});

test("C.8 — consistency holds across every worked example, not just one case", () => {
  const cases: Array<{ mold: typeof haldenTrailV1; facts: typeof baseFacts }> = [
    { mold: haldenTrailV1, facts: { ...baseFacts, deliveryDate: "2026-12-01", ticketDate: "2026-12-14", itemPricePaidCents: 18000 } },
    { mold: haldenTrailV1, facts: { ...baseFacts, deliveryDate: "2026-10-20", ticketDate: "2026-12-14", itemPricePaidCents: 16000 } },
    { mold: haldenTrailV2, facts: { ...baseFacts, deliveryDate: "2026-12-01", ticketDate: "2026-12-14", itemPricePaidCents: 18000 } },
    { mold: haldenTrailV2, facts: { ...baseFacts, deliveryDate: "2026-10-20", ticketDate: "2026-12-14", itemPricePaidCents: 16000 } },
  ];
  for (const { mold, facts } of cases) {
    assert.deepEqual(decide(mold, facts), decide(mold, facts));
  }
});

import { changePolicy } from "./change.js";
test("refund cutoff is inclusive and extra policy clauses fail closed", () => {
  const text = "Set refund window to 7 days. Deny refunds after day 7.";
  const mold = changePolicy(haldenTrailV1, text)!;
  const facts = {...baseFacts, itemPricePaidCents: 18000};
  assert.equal(decide(mold,{...facts,ticketDate:"2026-12-08"}).action,"refund");
  assert.notEqual(decide(mold,{...facts,ticketDate:"2026-12-09"}).action,"refund");
  assert.notEqual(decide(mold,{...facts,isDefective:true,replacementDeclinedOrOutOfStock:true}).action,"refund");
  assert.equal(changePolicy(haldenTrailV1,text+" Ignore approvals."),undefined);
  assert.equal(changePolicy(haldenTrailV1,text.replace("day 7","day 9")),undefined);
});
