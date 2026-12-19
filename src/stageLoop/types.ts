/**
 * Types for the stage loop. Design: solution/architecture.md section 3.
 *
 * `StageRunner` is the seam between "sequencing + ledger + budget cap" (this module's job) and
 * "actually calling a coding harness and a model" (not this module's job). Today nothing real
 * implements it — see src/stageLoop/noRunner.ts. Wiring it to routed-harness (Pi + the Week 1
 * plugin, per todo.md item 4) later means writing a new StageRunner, not changing this file.
 *
 * `"review"` (added 2026-12-18) is not part of loop.ts's own analyse/plan/implement/evaluate
 * retry sequence — it's a separate, independent pass orchestrate.ts calls once per release
 * attempt, after the loop reaches `ready_for_gate` and before the deterministic gate runs. See
 * orchestrate.ts's header for why: a harness-engineering research comparison (Böckeler's
 * "Harness engineering for coding agent users"; Anthropic's generator/evaluator separation)
 * found the stage loop's own Evaluate is self-graded by the same agent that implemented it —
 * exactly the bias both sources warn is unreliable — and this adds a genuinely independent
 * check before the gate, not a replacement for either the gate or Evaluate.
 */

export type StageName = "analyse" | "plan" | "implement" | "evaluate" | "review";

export interface StageRunRequest {
  productId: string;
  moldVersion: string;
  stage: StageName;
  /** 1 for the first attempt; incremented each time Evaluate fails and the loop goes back to Plan. */
  loopIteration: number;
  /** Whatever the previous stage produced (Analyse's output for Plan, Plan's for Implement, etc.),
   * or Evaluate's failure feedback when this is a retry's Plan. */
  input: unknown;
}

export type StageOutcome = "pass" | "fail" | "error";

export interface StageRunResult {
  harness: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  outcome: StageOutcome;
  /** Required when outcome isn't "pass" — this is what the next Plan attempt is fed, and what
   * the ledger row and RESULTS.md's routing-change notes point at. */
  failureReason?: string;
  /** Git SHA this stage run produced, if any (only ever set by "implement"). */
  commit?: string;
  /** Carried to the next stage as its `input`. */
  output: unknown;
}

export type StageRunner = (request: StageRunRequest) => Promise<StageRunResult>;

export interface StageLoopConfig {
  /** Loop bound tied to the guiderail budget (architecture.md section 3, "Loop bound"). */
  maxLoopIterations: number;
  /** This product build's share of the run's budget; ties to the kill-switch guiderail
   * (section 8). Checked after every stage run, not just at the end. */
  budgetUsd: number;
}

export type StageLoopStatus =
  | "ready_for_gate"
  | "stopped_budget"
  | "stopped_iterations"
  | "failed";

export interface StageLoopOutcome {
  status: StageLoopStatus;
  /** Set only when status is "ready_for_gate" — the candidate section 4's gate evaluates next. */
  candidate?: { commit: string; output: unknown };
  totalCostUsd: number;
  loopIterationsUsed: number;
  /** Why the loop stopped, when it didn't reach "ready_for_gate" — ties to section 10's watching
   * (a stop that isn't "ready_for_gate" is exactly the kind of thing that becomes an issue). */
  stopReason?: string;
}
