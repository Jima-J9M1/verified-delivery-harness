/**
 * The stage loop orchestrator: Analyse → Plan → Implement → Evaluate, with Evaluate failing
 * sending the loop back to Plan (never back to Analyse — the task breakdown doesn't change just
 * because the implementation needed another pass), bounded by a loop-iteration cap and a budget
 * ceiling tied to the guiderail kill switch. Design: solution/architecture.md section 3.
 *
 * This file only sequences stages, writes the ledger, and enforces the cap — it never decides
 * what a stage actually does. That's entirely `StageRunner`'s job (src/stageLoop/types.ts),
 * which is what makes this loop testable today, with a scripted fake runner, before any real
 * coding harness is wired in.
 */

import { randomUUID } from "node:crypto";
import { Ledger } from "./ledger.js";
import type { StageLoopConfig, StageLoopOutcome, StageRunner, StageRunResult } from "./types.js";

async function runStage(
  ledger: Ledger,
  runId: string,
  productId: string,
  moldVersion: string,
  stage: "analyse" | "plan" | "implement" | "evaluate",
  loopIteration: number,
  input: unknown,
  runner: StageRunner,
): Promise<StageRunResult> {
  const startedAt = new Date().toISOString();
  const result = await runner({ productId, moldVersion, stage, loopIteration, input });
  const endedAt = new Date().toISOString();

  // Written the moment this stage run finishes — including a fail or an error — never batched
  // until the loop as a whole succeeds. A failed iteration is still a real cost RESULTS.md has
  // to account for.
  ledger.append({
    runId,
    product: productId,
    moldVersion,
    stage,
    loopIteration,
    harness: result.harness,
    model: result.model,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    costUsd: result.costUsd,
    startedAt,
    endedAt,
    outcome: result.outcome,
    commit: result.commit,
  });

  return result;
}

export async function runStageLoop(opts: {
  productId: string;
  moldVersion: string;
  runner: StageRunner;
  ledger: Ledger;
  config: StageLoopConfig;
  runId?: string;
  /** Fed to Analyse only. Used by src/release/orchestrate.ts to signal a post-gate-rejection
   * retry (e.g. the attempt number) — never check-specific detail; see
   * solution/architecture.md section 4, "Retrying after a gate rejection". Defaults to
   * undefined, i.e. a first attempt's Analyse gets no special input, same as before this option
   * existed. */
  analyseInput?: unknown;
}): Promise<StageLoopOutcome> {
  const { productId, moldVersion, runner, ledger, config } = opts;
  const runId = opts.runId ?? randomUUID();

  let totalCostUsd = 0;
  let loopIterationsUsed = 0;

  if (!Number.isFinite(config.budgetUsd) || config.budgetUsd <= 0) {
    return { status: "stopped_budget", totalCostUsd, loopIterationsUsed, stopReason: "No model budget available" };
  }
  const overBudget = (): boolean => totalCostUsd >= config.budgetUsd;

  // Analyse — once, not part of the Plan/Implement/Evaluate retry loop.
  const analyse = await runStage(ledger, runId, productId, moldVersion, "analyse", 1, opts.analyseInput, runner);
  totalCostUsd += analyse.costUsd;
  if (analyse.outcome !== "pass") {
    return {
      status: "failed",
      totalCostUsd,
      loopIterationsUsed,
      stopReason: `analyse did not pass: ${analyse.failureReason ?? "no reason given"}`,
    };
  }
  if (overBudget()) {
    return { status: "stopped_budget", totalCostUsd, loopIterationsUsed, stopReason: "budget exceeded after analyse" };
  }

  let planInput: unknown = analyse.output;

  for (let iteration = 1; iteration <= config.maxLoopIterations; iteration += 1) {
    loopIterationsUsed = iteration;

    const plan = await runStage(ledger, runId, productId, moldVersion, "plan", iteration, planInput, runner);
    totalCostUsd += plan.costUsd;
    if (plan.outcome !== "pass") {
      return {
        status: "failed",
        totalCostUsd,
        loopIterationsUsed,
        stopReason: `plan did not pass on iteration ${iteration}: ${plan.failureReason ?? "no reason given"}`,
      };
    }
    if (overBudget()) {
      return { status: "stopped_budget", totalCostUsd, loopIterationsUsed, stopReason: `budget exceeded after plan (iteration ${iteration})` };
    }

    const implement = await runStage(ledger, runId, productId, moldVersion, "implement", iteration, plan.output, runner);
    totalCostUsd += implement.costUsd;
    if (implement.outcome !== "pass") {
      return {
        status: "failed",
        totalCostUsd,
        loopIterationsUsed,
        stopReason: `implement did not pass on iteration ${iteration}: ${implement.failureReason ?? "no reason given"}`,
      };
    }
    if (overBudget()) {
      return { status: "stopped_budget", totalCostUsd, loopIterationsUsed, stopReason: `budget exceeded after implement (iteration ${iteration})` };
    }

    const evaluate = await runStage(ledger, runId, productId, moldVersion, "evaluate", iteration, implement.output, runner);
    totalCostUsd += evaluate.costUsd;

    if (evaluate.outcome === "pass") {
      if (!implement.commit) {
        return {
          status: "failed",
          totalCostUsd,
          loopIterationsUsed,
          stopReason: "evaluate passed but implement produced no commit — nothing for the gate to check",
        };
      }
      return {
        status: "ready_for_gate",
        candidate: { commit: implement.commit, output: implement.output },
        totalCostUsd,
        loopIterationsUsed,
      };
    }

    if (overBudget()) {
      return { status: "stopped_budget", totalCostUsd, loopIterationsUsed, stopReason: `budget exceeded after evaluate (iteration ${iteration})` };
    }

    // Evaluate failed or errored: loop back to Plan with the failure as feedback, not back to
    // Analyse, and not a silent retry of the same plan.
    planInput = { previousPlanInput: planInput, evaluateFailure: evaluate.failureReason };
  }

  return {
    status: "stopped_iterations",
    totalCostUsd,
    loopIterationsUsed,
    stopReason: `evaluate did not pass within ${config.maxLoopIterations} iterations`,
  };
}
