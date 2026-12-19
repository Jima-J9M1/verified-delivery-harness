import { test } from "node:test";
import assert from "node:assert/strict";

import { decide } from "../policy/engine.js";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { healthCheck } from "./healthCheck.js";

test("the real engine passes its own health check", async () => {
  const result = await healthCheck(decide, haldenTrailV1);
  assert.equal(result.healthy, true);
});

test("a candidate that throws fails health, with the error as the reason", async () => {
  const result = await healthCheck(() => {
    throw new Error("boom");
  }, haldenTrailV1);
  assert.equal(result.healthy, false);
  assert.match(result.reason ?? "", /boom/);
});

test("a candidate returning a malformed Decision fails health, not silently passed", async () => {
  const result = await healthCheck(
    () =>
      ({
        action: "not_a_real_action",
        needsApproval: false,
        ruleRefs: ["R1"],
        explanation: "nope",
      }) as never,
    haldenTrailV1,
  );
  assert.equal(result.healthy, false);
  assert.match(result.reason ?? "", /unrecognized action/);
});

test("a candidate returning no ruleRefs fails health", async () => {
  const result = await healthCheck(
    () =>
      ({
        action: "decline",
        needsApproval: false,
        ruleRefs: [],
        explanation: "nope",
      }) as never,
    haldenTrailV1,
  );
  assert.equal(result.healthy, false);
  assert.match(result.reason ?? "", /no ruleRefs/);
});
