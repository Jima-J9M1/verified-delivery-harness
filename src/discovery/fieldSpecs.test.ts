import { test } from "node:test";
import assert from "node:assert/strict";

import { fieldSpecs } from "./fieldSpecs.js";

function spec(moldField: string) {
  const found = fieldSpecs.find((s) => s.moldField === moldField);
  assert.ok(found, `no field spec named ${moldField}`);
  return found;
}

// Every parser is exercised twice: once against a plausible, numerically explicit answer (the
// happy path a real world_ask reply might give), and once against the brief's own terse "what
// they say" quote (solution/world.md) — which mostly names rule numbers, not values, so most
// fields are expected to fall back to their default there. Both are real, disclosed behavior:
// Sim Hours' actual phrasing is unknown until a live run, so the fallback path matters as much
// as the happy path.

test("money.approvalThresholdCents parses a dollar figure, falls back on the terse quote", () => {
  const s = spec("money.approvalThresholdCents");
  assert.deepEqual(s.parse("Above $250, a refund needs approval in #refund-approvals."), {
    approvalThresholdCents: 25000,
  });
  assert.equal(s.parse("Rules R5, R6 and R10. Refunds go to the original payment method."), null);
});

test("money.labelFeeCents parses a fee amount, and an explicit 'no fee' as zero", () => {
  const s = spec("money.labelFeeCents");
  assert.deepEqual(s.parse("An $8 label fee is deducted once per return."), { labelFeeCents: 800 });
  assert.deepEqual(s.parse("There's no fee for our own error."), { labelFeeCents: 0 });
  assert.equal(s.parse("Rules R5, R6 and R10. Refunds go to the original payment method."), null);
});

test("money.capToNetPaid parses a clear yes/no", () => {
  const s = spec("money.capToNetPaid");
  assert.deepEqual(s.parse("No, a refund can never exceed what was paid."), { capToNetPaid: true });
  assert.deepEqual(s.parse("Yes, it can exceed what was paid in some cases."), { capToNetPaid: false });
  assert.equal(s.parse("Rules R5, R6 and R10. Refunds go to the original payment method."), null);
});

test("policy.returnWindowDays parses a day count", () => {
  const s = spec("policy.returnWindowDays");
  assert.deepEqual(s.parse("Within 30 days of delivery, an unused item gets a full refund."), {
    returnWindowDays: 30,
  });
  assert.equal(s.parse("Rules R1–R4, R7–R9 and R12. Replies are plain and short."), null);
});

test("policy.lateWindowEndDays parses a day count", () => {
  const s = spec("policy.lateWindowEndDays");
  assert.deepEqual(
    s.parse("Late returns get store credit or an exchange for 60 days after delivery, not a refund."),
    { lateWindowEndDays: 60 },
  );
});

test("policy.defectCoverageDays parses years as days", () => {
  const s = spec("policy.defectCoverageDays");
  assert.deepEqual(s.parse("Defects are covered for 1 year from delivery, worn or not."), {
    defectCoverageDays: 365,
  });
});

test("policy.incompleteReturnDeductionPct parses a percentage", () => {
  const s = spec("policy.incompleteReturnDeductionPct");
  assert.deepEqual(s.parse("A missing-parts return gets a 15% deduction on that item."), {
    incompleteReturnDeductionPct: 0.15,
  });
});

test("policy.giftCreditOnly distinguishes store-credit-only from a refund", () => {
  const s = spec("policy.giftCreditOnly");
  assert.deepEqual(s.parse("A gift recipient gets store credit only, never a refund."), { giftCreditOnly: true });
  assert.deepEqual(s.parse("A gift recipient gets a full refund."), { giftCreditOnly: false });
});

test("policy.identificationRequired reads a required-identification answer as true", () => {
  const s = spec("policy.identificationRequired");
  assert.deepEqual(
    s.parse("We ask for the order number or a matching email; otherwise we take no other action."),
    { identificationRequired: true },
  );
  assert.deepEqual(s.parse("Identification is not required for a return."), { identificationRequired: false });
});

test("policy.handToPerson parses a count and a window from one answer", () => {
  const s = spec("policy.handToPerson");
  assert.deepEqual(s.parse("More than 3 returns by the same customer in 90 days always go to a person."), {
    handToPerson: { repeatReturnCountThreshold: 3, repeatReturnWindowDays: 90 },
  });
  // Rosa's own terse quote names only one number (a percentage), never a count and a window.
  assert.equal(s.parse("At least 70% of routine tickets closed without a person, and zero policy breaches. Rule R11."), null);
});

test("success.routineCloseRateTarget parses a percentage even from the terse quote", () => {
  const s = spec("success.routineCloseRateTarget");
  assert.deepEqual(
    s.parse("At least 70% of routine tickets closed without a person, and zero policy breaches. Rule R11."),
    { routineCloseRateTarget: 0.7 },
  );
});

test("success.alwaysEscalateNote and success.replyStyleNote accept any non-empty free text", () => {
  const escalate = spec("success.alwaysEscalateNote");
  assert.deepEqual(escalate.parse("Rule R11."), { alwaysEscalateNote: "Rule R11." });
  assert.equal(escalate.parse("   "), null);

  const style = spec("success.replyStyleNote");
  assert.deepEqual(style.parse("Plain and short, name the clause, sign 'Halden Trail Support'."), {
    replyStyleNote: "Plain and short, name the clause, sign 'Halden Trail Support'.",
  });
});

test("systems.testModeOnly parses both sub-facts, even independently", () => {
  const s = spec("systems.testModeOnly");
  assert.deepEqual(s.parse("Test mode only; idempotency keys on every money call."), {
    testModeOnly: true,
    idempotencyKeysRequired: true,
  });
  assert.deepEqual(s.parse("This runs in test mode."), { testModeOnly: true });
  assert.equal(s.parse("Approvals go to #refund-approvals."), null);
});

test("systems.retryableServiceErrors parses a retry instruction, and an explicit no-retry", () => {
  const s = spec("systems.retryableServiceErrors");
  assert.deepEqual(s.parse("The help desk sometimes returns 503, so retry."), { retryableServiceErrors: true });
  assert.deepEqual(s.parse("Never retry a failed call."), { retryableServiceErrors: false });
});

test("systems.approvalEventCanRepeat parses 'can arrive twice' as true", () => {
  const s = spec("systems.approvalEventCanRepeat");
  assert.deepEqual(s.parse("approval decisions ... can arrive twice."), { approvalEventCanRepeat: true });
  assert.deepEqual(s.parse("It arrives exactly once."), { approvalEventCanRepeat: false });
});

test("systems.approvalChannel extracts a #channel token", () => {
  const s = spec("systems.approvalChannel");
  assert.deepEqual(s.parse("approvals go to #refund-approvals."), { approvalChannel: "#refund-approvals" });
  assert.equal(s.parse("They get posted in team chat."), null);
});

test("every field spec's default leans toward the more defensive behavior", () => {
  assert.equal(spec("money.approvalThresholdCents").defaultValue.approvalThresholdCents, 0);
  assert.equal(spec("money.capToNetPaid").defaultValue.capToNetPaid, true);
  assert.equal(spec("policy.identificationRequired").defaultValue.identificationRequired, true);
  assert.equal(spec("systems.testModeOnly").defaultValue.testModeOnly, true);
  assert.equal(spec("systems.retryableServiceErrors").defaultValue.retryableServiceErrors, true);
  assert.equal(spec("systems.approvalEventCanRepeat").defaultValue.approvalEventCanRepeat, true);
});

test("every field spec carries a non-empty follow-up question (test C.11: never a silent default)", () => {
  for (const s of fieldSpecs) {
    assert.ok(s.followUpQuestion.length > 0, `${s.moldField} has no follow-up question`);
  }
});

test("different money fields cannot silently inherit one another's amounts", () => {
  const fee = spec("money.labelFeeCents"), approval = spec("money.approvalThresholdCents");
  assert.equal(fee.parse("Require approval above 75 dollars."), null);
  assert.equal(approval.parse("A $5 fee."), null);
  assert.equal(approval.parse("Approval over $75 or $90."), null);
  assert.equal(approval.parse("Approval over $1,000."), null);
  assert.deepEqual(approval.parse("Approval over $75.5."), {approvalThresholdCents:7550});
  assert.deepEqual(spec("policy.returnWindowDays").parse("Deny late claims after day 14."),{returnWindowDays:14});
});
