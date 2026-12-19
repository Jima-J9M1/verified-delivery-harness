/**
 * The Halden Trail molds. v1 is the returns policy from discovery (world.md); v2 is the
 * mid-shift holiday change order's deltas, as its own version — never a patched v1
 * (solution/architecture.md section 2, "Versioning, not patching").
 *
 * In a real run these come from world_ask answers, logged to conversations/ (section 2).
 * Hand-written here because discovery isn't wired up yet; every field below traces to a named
 * person's answer in world.md, not a guess — the trace is informal (a code comment) for now,
 * and becomes a real `answered` log entry once discovery exists.
 */

import type { Mold } from "../types.js";

export const haldenTrailV1: Mold = {
  version: "halden-trail-v1",
  money: {
    approvalThresholdCents: 25000, // R10, Tomás
    labelFeeCents: 800, // R5, Ivy
    capToNetPaid: true, // R6, Tomás
  },
  policy: {
    returnWindowDays: 30, // R1, Ivy
    lateWindowEndDays: 60, // R2, Ivy
    lateReturnBonusPct: 0, // no bonus until the change order
    defectCoverageDays: 365, // R3, Ivy ("1 year from delivery")
    incompleteReturnDeductionPct: 0.15, // R7, Ivy
    giftCreditOnly: true, // R8, Ivy
    identificationRequired: true, // R9, Ivy
    handToPerson: {
      repeatReturnCountThreshold: 3, // R11, Rosa ("more than 3 returns ... in 90 days")
      repeatReturnWindowDays: 90,
    },
  },
  windowOverrides: [],
};

/** The mid-shift holiday change order: 45-day window for Nov 15–Dec 31 deliveries, a 10% bonus
 * on late-return store credit, and the approval threshold dropping to $150. */
export const haldenTrailV2: Mold = {
  ...haldenTrailV1,
  version: "halden-trail-v2",
  money: {
    ...haldenTrailV1.money,
    approvalThresholdCents: 15000,
  },
  policy: {
    ...haldenTrailV1.policy,
    lateReturnBonusPct: 0.10,
  },
  windowOverrides: [
    {
      deliveredFromDate: "2026-11-15",
      deliveredToDate: "2026-12-31",
      returnWindowDays: 45,
    },
  ],
};
