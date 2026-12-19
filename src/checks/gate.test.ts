/**
 * Two things this file has to prove, per the brief's own "questions to think with":
 *  1. The real policy engine passes the full check battery (the gate works on a good candidate).
 *  2. Each of several deliberately planted bugs gets caught, by a named check — not just "the
 *     gate failed somehow," but "check E8 is what caught this one." A check set that catches
 *     none of a mutant's bugs would be telling us the checks are weak; this is how we'd know.
 *
 * Each mutant wraps the real `decide` and corrupts exactly one thing, so everything the mutant
 * doesn't target still runs the real logic — the bug is isolated, not buried in a second
 * reimplementation of the whole engine.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { runGate } from "./gate.js";
import type { Decide } from "./gate.js";
import { haldenTrailChecks } from "./haldenTrailChecks.js";
import { decide } from "../policy/engine.js";
import type { ReturnRequestFacts } from "../policy/types.js";

test("the real engine passes the full check battery", async () => {
  const result = await runGate(decide, haldenTrailChecks);
  if (!result.pass) {
    const failures = result.results.filter((r) => !r.pass).map((r) => `${r.id}: ${r.reason}`);
    assert.fail(`expected every check to pass, but failed:\n${failures.join("\n")}`);
  }
  assert.equal(result.results.length, haldenTrailChecks.length);
});

// --- mutants: each corrupts exactly one rule's behavior ---

const mutantOffByOneThreshold: Decide = (mold, facts) => {
  const real = decide(mold, facts);
  if (real.amountCents === undefined) return real;
  // Bug: >= instead of > — an amount exactly at the threshold wrongly needs approval.
  const needsApproval = real.amountCents >= mold.money.approvalThresholdCents;
  return { ...real, needsApproval, approvalThresholdCents: needsApproval ? mold.money.approvalThresholdCents : undefined };
};

const mutantBonusAppliedBeforeCap: Decide = (mold, facts) => {
  const real = decide(mold, facts);
  if (real.action !== "exchange_or_credit_offer" || mold.policy.lateReturnBonusPct <= 0) return real;
  // Reproduces the real bug this engine had before it was fixed: bonus applied before the R6
  // cap, so the cap claws the bonus back instead of the bonus sitting on top of it.
  const netPaid = facts.itemPricePaidCents + facts.shippingFeePaidCents - facts.alreadyRefundedCents;
  const preBonus = Math.max(0, facts.itemPricePaidCents - mold.money.labelFeeCents);
  const withBonusFirst = Math.round(preBonus * (1 + mold.policy.lateReturnBonusPct));
  const buggyAmount = Math.min(withBonusFirst, netPaid);
  return { ...real, amountCents: buggyAmount };
};

function neutralize(facts: ReturnRequestFacts, overrides: Partial<ReturnRequestFacts>): ReturnRequestFacts {
  return { ...facts, ...overrides };
}

const mutantSkipHandToPerson: Decide = (mold, facts) => {
  const real = decide(mold, facts);
  if (real.action !== "hand_to_person") return real;
  // Bug: R11 was never implemented — falls through to whatever the window-based logic decides.
  return decide(
    mold,
    neutralize(facts, {
      isInjurySafetyIssue: false,
      isLegalThreat: false,
      hasOpenPaymentDispute: false,
      customerReturnCountInWindow: 0,
    }),
  );
};

const mutantSkipIdentificationCheck: Decide = (mold, facts) => {
  const real = decide(mold, facts);
  if (real.action !== "ask_for_identification") return real;
  // Bug: R9 was never implemented — proceeds as if identification were present.
  return decide(mold, neutralize(facts, { hasIdentification: true }));
};

const mutantSkipGiftOverride: Decide = (mold, facts) => {
  const real = decide(mold, facts);
  if (real.action !== "store_credit" || !facts.isGift) return real;
  // Bug: R8 was never implemented — a gift return pays out like an ordinary refund.
  return decide(mold, neutralize(facts, { isGift: false }));
};

const mutants: Array<{ name: string; decide: Decide; expectedCatch: string[] }> = [
  { name: "off-by-one approval boundary (>= instead of >)", decide: mutantOffByOneThreshold, expectedCatch: ["C9-exactly-250", "C9-exactly-150-post-change"] },
  { name: "late-return bonus applied before the R6 cap", decide: mutantBonusAppliedBeforeCap, expectedCatch: ["C6-E3-shaped"] },
  { name: "R11 hand-to-person never implemented", decide: mutantSkipHandToPerson, expectedCatch: ["E8", "E10"] },
  { name: "R9 identification check never implemented", decide: mutantSkipIdentificationCheck, expectedCatch: ["E6"] },
  { name: "R8 gift override never implemented", decide: mutantSkipGiftOverride, expectedCatch: ["E7"] },
];

for (const mutant of mutants) {
  test(`mutation test — ${mutant.name} — caught by name`, async () => {
    const result = await runGate(mutant.decide, haldenTrailChecks);
    assert.equal(result.pass, false, `expected the gate to reject this mutant, but it passed`);
    const failingIds = result.results.filter((r) => !r.pass).map((r) => r.id);
    for (const expectedId of mutant.expectedCatch) {
      assert.ok(
        failingIds.includes(expectedId),
        `expected check "${expectedId}" to catch this mutant; actual failing checks: ${failingIds.join(", ") || "(none)"}`,
      );
    }
  });
}

import { boundaryChecks } from "./boundaries.js";
import { decide as deposit } from "../policy/deposit.js";
import { haldenTrailV1 as sample } from "../policy/molds/haldenTrail.js";

test("an empty gate cannot authorize release", async () => {
  assert.equal((await runGate(deposit, [])).pass, false);
});
test("deposit checks reject missing approvals and overpayment", async () => {
  const mold = {...sample,version:"deposit-v1",money:{...sample.money,approvalThresholdCents:7500,labelFeeCents:0}};
  const cases = boundaryChecks(mold,true);
  assert.equal((await runGate(deposit,cases)).pass,true);
  assert.equal((await runGate((m,f)=>({...deposit(m,f),needsApproval:false}),cases)).pass,false);
  assert.equal((await runGate((m,f)=>deposit(m,{...f,alreadyRefundedCents:0}),cases)).pass,false);
});
