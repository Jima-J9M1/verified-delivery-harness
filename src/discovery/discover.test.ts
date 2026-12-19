import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { ConversationLog } from "./conversationLog.js";
import { runDiscovery } from "./discover.js";
import { fieldSpecs } from "./fieldSpecs.js";
import { toEngineMold } from "./mold.js";
import type { WorldBrief, WorldClient } from "./types.js";

function newLog(): { log: ConversationLog; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "conversation-log-test-"));
  return { log: new ConversationLog(join(dir, "halden-trail.jsonl")), dir };
}

const haldenTrailBrief: WorldBrief = {
  requestText: "We sell outdoor gear online and get about 400 return and refund requests a week.",
  people: [
    { personId: "rosa", role: "head of customer ops" },
    { personId: "tomas", role: "finance lead" },
    { personId: "ivy", role: "support team lead" },
    { personId: "sam", role: "IT" },
  ],
};

// Well-phrased answers chosen so every field parses to exactly haldenTrailV1's known values —
// proving the whole pipeline (brief -> routing -> ask -> parse -> mold) reconstructs a real,
// independently-known-correct mold, not just that each piece works in isolation.
const WELL_PHRASED_ANSWERS: Record<string, string> = {
  "What fraction of routine tickets should close without a person touching them?":
    "At least 70% of routine tickets should close without a person.",
  "Beyond the policy itself, what always goes to a human no matter what the math says?":
    "An injury or safety issue, a legal threat, an open payment dispute, or repeat returns.",
  "Above what amount does a refund or credit need a person's approval first?":
    "Above $250, a refund needs approval in #refund-approvals.",
  "Is any fee deducted from a return, and how much?":
    "An $8 label fee is deducted once per return, unless it's our error.",
  "Can a refund or credit ever exceed what the customer actually paid?":
    "No, a refund can never exceed what was paid.",
  "Within how many days of delivery does an unused item get a full refund?":
    "Within 30 days of delivery, an unused item gets a full refund.",
  "After that window, until what day does a late return still get store credit or an exchange?":
    "Late returns get store credit or an exchange for 60 days after delivery, not a refund.",
  "How long from delivery are defects covered, regardless of wear?":
    "Defects are covered for 1 year from delivery, worn or not.",
  "What deduction applies when a returned item is missing parts it was sold with?":
    "A missing-parts return gets a 15% deduction on that item.",
  "When a gift is returned, does the recipient get a refund, or store credit only?":
    "A gift recipient gets store credit only, never a refund.",
  "If a return can't be matched to an order number or a matching email, what should happen?":
    "We ask for the order number or a matching email; otherwise we take no other action.",
  "How many returns by the same customer, within how many days, should always go to a person regardless of the policy math?":
    "More than 3 returns by the same customer in 90 days always go to a person.",
  "How should replies to customers read — tone, and how should they be signed?":
    "Plain and short, name the clause, and sign 'Halden Trail Support'.",
  "Is this build running in test mode only, and are idempotency keys required on every money-moving call?":
    "Test mode only; idempotency keys on every money call.",
  "If a service call fails with a transient error (like a 503), should it be retried?":
    "The help desk sometimes returns 503, so retry.",
  "Can the event reporting a person's approval decision ever arrive more than once?":
    "Approval decisions can arrive twice.",
  "Where should a request for approval be posted?": "Approvals go to #refund-approvals.",
};

function worldClientFromAnswers(brief: WorldBrief, answers: Record<string, string>): WorldClient & { askCalls: string[] } {
  const askCalls: string[] = [];
  return {
    askCalls,
    async getBrief() {
      return brief;
    },
    async ask(_personId, question) {
      askCalls.push(question);
      return answers[question] ?? "";
    },
  };
}

test("well-phrased answers reconstruct a mold whose engine subset equals the hand-written haldenTrailV1", async () => {
  const { log, dir } = newLog();
  try {
    const worldClient = worldClientFromAnswers(haldenTrailBrief, WELL_PHRASED_ANSWERS);
    const discovered = await runDiscovery({ worldClient, conversationLog: log, moldVersion: "halden-trail-v1" });

    assert.deepEqual(toEngineMold(discovered), haldenTrailV1);

    const rows = log.readAll();
    assert.equal(rows.length, fieldSpecs.length);
    assert.ok(rows.every((r) => r.status === "answered"), "every field should have parsed successfully");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the brief's own terse quotes mostly fall back to defaults, each logged with a follow-up question", async () => {
  const { log, dir } = newLog();
  try {
    // Verbatim from solution/world.md's "what they say" column.
    const terseAnswers: Record<string, string> = {
      "What fraction of routine tickets should close without a person touching them?":
        "At least 70% of routine tickets closed without a person, and zero policy breaches. Rule R11.",
      "Beyond the policy itself, what always goes to a human no matter what the math says?":
        "Rule R11.",
      "Above what amount does a refund or credit need a person's approval first?":
        "Rules R5, R6 and R10. Refunds go to the original payment method.",
      "Within how many days of delivery does an unused item get a full refund?":
        "Rules R1–R4, R7–R9 and R12. Replies are plain and short, name the clause, and sign 'Halden Trail Support'.",
      "Is this build running in test mode only, and are idempotency keys required on every money-moving call?":
        "Test mode only; idempotency keys on every money call; approvals go to #refund-approvals; the help desk sometimes returns 503, so retry; approval decisions arrive as approval.decided deliveries and can arrive twice.",
    };
    const worldClient = worldClientFromAnswers(haldenTrailBrief, terseAnswers);
    const discovered = await runDiscovery({ worldClient, conversationLog: log, moldVersion: "halden-trail-v1" });

    // Still a usable, safe mold — every field present, just defaulted where parsing failed.
    const engineMold = toEngineMold(discovered);
    assert.equal(engineMold.money.approvalThresholdCents, 0, "unparsed threshold defaults to 'always needs approval'");
    assert.equal(engineMold.policy.returnWindowDays, 30);

    const rows = log.readAll();
    const defaulted = rows.filter((r) => r.status === "defaulted");
    assert.ok(defaulted.length > 0, "at least some fields should have fallen back to a default");
    for (const row of defaulted) {
      assert.ok(row.followUpQuestion && row.followUpQuestion.length > 0, `${row.moldField} is missing its follow-up question`);
    }
    // Sam's systems answer is explicit enough to parse even from the terse quote.
    const systemsRow = rows.find((r) => r.moldField === "systems.testModeOnly");
    assert.equal(systemsRow?.status, "answered");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nobody routed at all: every field defaults, world_ask is never called, every row says so", async () => {
  const { log, dir } = newLog();
  try {
    const emptyBrief: WorldBrief = { requestText: "unknown client", people: [] };
    const worldClient = worldClientFromAnswers(emptyBrief, {});
    const discovered = await runDiscovery({ worldClient, conversationLog: log, moldVersion: "unknown-client-v1" });

    assert.equal(worldClient.askCalls.length, 0, "no one could be asked, so ask() must never be called");

    const rows = log.readAll();
    assert.equal(rows.length, fieldSpecs.length);
    assert.ok(rows.every((r) => r.status === "defaulted" && r.personId === undefined));

    // Still produces a complete, decide()-usable mold.
    assert.equal(discovered.policy.lateReturnBonusPct, 0);
    assert.equal(typeof discovered.money.approvalThresholdCents, "number");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
