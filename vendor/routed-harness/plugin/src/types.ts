// Shared types. Prices are dollars per million tokens.
export type Tier = "cheap" | "middle" | "strong";
export type Effort = "low" | "medium" | "high";
export const TIER_ORDER: Tier[] = ["cheap", "middle", "strong"];
export const rank = (t: Tier) => TIER_ORDER.indexOf(t);

export interface ModelInfo {
  id: string; tier: Tier; provider: string;
  input: number; read: number; write: number; output: number;
  ttlSec: number;        // provider cache lifetime
  effortChangeResetsMessages: boolean; // Anthropic: changing thinking params invalidates cached messages (docs)
}

export interface Signals { failedTests: number; failedCommands: number; repeatedEdits: number; cleanCalls: number }

// Everything the router knows at a decision point (turn_end).
export interface State {
  model: string; effort: Effort;
  prefixTokens: number;          // P: tokens the provider saw last call (input + cacheRead + cacheWrite)
  newTokens: number;             // N: last reply + new tool results
  secondsSinceLastCall: number;
  compacted: boolean;            // Pi compacted since the last call
  systemTokens?: number;         // system prompt + tools: survives compaction and (on Anthropic) effort changes
  warmAfterCompaction?: number;  // tokens still cached after compaction (system prompt + tools), finding F6
  paths: string[];               // files touched or named in the ticket
  ticket: string;                // the task text (untrusted)
  signals: Signals;
  callsSinceSwitch: number;
  failuresSinceEffortRaise: number | null; // null = effort not raised for this trouble yet
  expectedRemainingCalls: number;
}

export interface Suggestion { tier: Tier; effort: Effort; confidence: number; reason: string }

export interface Estimate { stay: number; switch?: number; effort?: number; paybackCalls?: number; warm: boolean }

export interface Decision {
  action: "stay" | "effort" | "switch";
  model: string; effort: Effort;
  rule: string;                  // which rule fired (goes into the trace)
  engine: Suggestion;
  estimate?: Estimate;
}

/** An engine only SUGGESTS a tier and effort. It never sees the policy; the router applies the policy after it. */
export interface Engine { name: string; suggest(s: State): Suggestion }

export interface Router { name: string; engine: string; decide(s: State): Decision }
