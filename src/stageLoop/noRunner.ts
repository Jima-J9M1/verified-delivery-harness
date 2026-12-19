/**
 * The honest default StageRunner: no coding harness is wired in yet (routed-harness/Pi
 * integration is still todo.md item 4's open work). Every call errors immediately, with zero
 * cost and zero tokens, rather than fabricating a "pass" with no model behind it — the same
 * discipline as the front door's `deliver` stub (src/frontDoor.ts).
 */

import type { StageRunner } from "./types.js";

export const noRunner: StageRunner = async (request) => ({
  harness: "none",
  model: "none",
  tokensIn: 0,
  tokensOut: 0,
  costUsd: 0,
  outcome: "error",
  failureReason:
    `No coding harness is wired in yet for stage "${request.stage}" ` +
    "(routed-harness/Pi integration — todo.md item 4 — isn't built). Refusing to fabricate a " +
    "result rather than claim a stage ran when nothing did.",
  output: undefined,
});
