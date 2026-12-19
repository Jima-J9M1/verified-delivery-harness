import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildStagePrompt,
  lastAssistantText,
  modelsUsedLabel,
  parseStageResult,
  sumUsageFromDecisionsJsonl,
} from "./protocol.js";

test("buildStagePrompt names the stage and includes the input as JSON", () => {
  const prompt = buildStagePrompt({
    productId: "halden-trail",
    moldVersion: "halden-trail-v1",
    stage: "implement",
    loopIteration: 2,
    input: { plan: "step 1" },
  });
  assert.ok(prompt.includes("halden-trail"));
  assert.ok(prompt.includes("halden-trail-v1"));
  assert.ok(prompt.toLowerCase().includes("implement"));
  assert.ok(prompt.includes('"plan": "step 1"'));
  // Implement's own instruction tells it not to self-report the commit.
  assert.ok(prompt.toLowerCase().includes("git"));
});

test("parseStageResult reads a well-formed pass line", () => {
  const text = 'Some prose.\nSTAGE_RESULT: {"outcome":"pass","output":{"commit":"irrelevant"}}';
  const result = parseStageResult(text);
  assert.deepEqual(result, { outcome: "pass", reason: undefined, output: { commit: "irrelevant" } });
});

test("parseStageResult reads a well-formed fail line with a reason", () => {
  const text = 'STAGE_RESULT: {"outcome":"fail","reason":"npm test exited 1: 3 failing"}';
  const result = parseStageResult(text);
  assert.deepEqual(result, { outcome: "fail", reason: "npm test exited 1: 3 failing", output: undefined });
});

test("parseStageResult returns null, never a guessed outcome, when the line is missing", () => {
  assert.equal(parseStageResult("I finished the task, looks good."), null);
});

test("parseStageResult returns null on malformed JSON", () => {
  assert.equal(parseStageResult("STAGE_RESULT: {not json}"), null);
});

test("parseStageResult returns null when outcome isn't exactly pass/fail", () => {
  assert.equal(parseStageResult('STAGE_RESULT: {"outcome":"maybe"}'), null);
});

test("lastAssistantText picks message_end, not message_update, and the LAST assistant message", () => {
  const lines = [
    JSON.stringify({ type: "session", id: "x" }),
    JSON.stringify({ type: "message_start", message: { role: "user", content: "hi" } }),
    JSON.stringify({ type: "message_update", usage: {}, assistantMessageEvent: { type: "text_delta", delta: "wrong" } }),
    JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "first answer" }] } }),
    JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "final answer" }] } }),
  ];
  assert.equal(lastAssistantText(lines), "final answer");
});

test("lastAssistantText returns null when no assistant message ever completed", () => {
  const lines = [JSON.stringify({ type: "session", id: "x" }), JSON.stringify({ type: "agent_start" })];
  assert.equal(lastAssistantText(lines), null);
});

test("lastAssistantText tolerates a malformed line without crashing", () => {
  const lines = ["not json at all", JSON.stringify({ type: "message_end", message: { role: "assistant", content: "ok" } })];
  assert.equal(lastAssistantText(lines), "ok");
});

test("sumUsageFromDecisionsJsonl sums input+cacheRead as tokensIn and output as tokensOut, across calls", () => {
  const lines = [
    JSON.stringify({ ev: "session_start" }),
    JSON.stringify({ ev: "usage", input: 100, cacheRead: 20, output: 30 }),
    JSON.stringify({ ev: "decision", input: 9999 }), // not a usage line — must be ignored
    JSON.stringify({ ev: "usage", input: 50, cacheRead: 0, output: 10 }),
  ];
  assert.deepEqual(sumUsageFromDecisionsJsonl(lines), { tokensIn: 170, tokensOut: 40 });
});

test("modelsUsedLabel joins multiple models, reports unknown for an empty receipt", () => {
  assert.equal(modelsUsedLabel({ "model/a": {}, "model/b": {} }), "model/a+model/b");
  assert.equal(modelsUsedLabel({}), "unknown");
});
