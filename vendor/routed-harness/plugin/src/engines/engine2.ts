// Engine 2: a difficulty score, no LLM. Where engine 1 fires on single thresholds ("3 failed tests"),
// engine 2 adds every signal into one score and maps the score to a tier. It only SUGGESTS; the router
// applies the same policy after it (test T5). It never imports the policy.
import type { Engine, State, Suggestion, Tier } from "../types.ts";

/** The engine's own weights. Changing these is an engine change, not a policy change. */
export const SCORE_CONFIG = {
  weights: {
    failedTest: 0.15,      // per failing test, counted up to maxFailedTests
    failedCommand: 0.2,    // per failed command in a row
    repeatedEdit: 0.15,    // per edit to the same file since tests last passed
    cleanCall: -0.12,      // per clean turn in a row
    longTicket: 0.3,       // ticket over longTicketChars
    manyPaths: 0.2,        // more than manyPaths files touched or named
    bigPrefix: 0.2,        // context over bigPrefixTokens: long sessions are harder
  },
  maxFailedTests: 10, longTicketChars: 2000, manyPaths: 3, bigPrefixTokens: 80_000,
  strongAt: 0.8, middleAt: 0.3, highEffortAt: 1.0,
};

export function difficulty(s: State, c = SCORE_CONFIG): number {
  const w = c.weights, g = s.signals;
  let score = 0.3; // prior: an unknown coding task starts as "middle"
  score += Math.min(g.failedTests, c.maxFailedTests) * w.failedTest;
  score += g.failedCommands * w.failedCommand;
  score += g.repeatedEdits * w.repeatedEdit;
  score += g.cleanCalls * w.cleanCall;
  if (s.ticket.length > c.longTicketChars) score += w.longTicket;
  if (s.paths.length > c.manyPaths) score += w.manyPaths;
  if (s.prefixTokens > c.bigPrefixTokens) score += w.bigPrefix;
  return Math.max(0, score);
}

export function scoreSuggest(s: State, c = SCORE_CONFIG): Suggestion {
  const d = difficulty(s, c);
  const tier: Tier = d >= c.strongAt ? "strong" : d >= c.middleAt ? "middle" : "cheap";
  const effort = d >= c.highEffortAt ? "high" : d >= c.strongAt ? "medium" : "low";
  const margin = Math.min(Math.abs(d - c.strongAt), Math.abs(d - c.middleAt));
  return { tier, effort, confidence: Math.min(1, 0.5 + margin), reason: `difficulty ${d.toFixed(2)}` };
}

export const engine2: Engine = { name: "engine2", suggest: (s) => scoreSuggest(s) };
