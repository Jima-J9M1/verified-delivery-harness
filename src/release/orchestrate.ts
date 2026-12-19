/**
 * Wires the stage loop's output into the gate: a candidate only becomes `released` after the
 * examiner's independent checks pass. The stage loop's own Evaluate is the builder's
 * self-check and can share the builder's blind spots (solution/architecture.md section 3); this
 * is the point where that self-check is required to clear a second, independent bar before
 * anything is considered shippable.
 *
 * Retrying after a gate rejection — decided in solution/architecture.md section 4, revised
 * 2026-12-18 after comparing this harness against the harness-engineering literature (Birgitta
 * Böckeler's "Harness engineering for coding agent users"; Anthropic's "Harness design for
 * long-running application development"): a rejection starts a brand-new attempt from Analyse.
 * What's carried into it: the attempt number, and now also `failedRuleTags` — which mold rule(s)
 * (e.g. "R10") a failing check exercised, never which specific check it was or any input/
 * expected value a check case asserts (`CheckResult.reason`, `haldenTrailChecks.ts`'s literal
 * numbers). Böckeler's finding is that a sensor's feedback should be written for the agent to
 * act on — she calls it "a positive kind of prompt injection" — and a retry that gets zero
 * signal is weaker than one that gets some; the risk a fully blunt policy was guarding against
 * (patching toward a known held-out case instead of re-deriving a correct implementation from
 * the mold) is addressed by keeping the signal at the rule-category level, never the literal
 * case data. Bounded two ways, same as the stage loop's own internal retry bound: a small
 * attempt cap, and a *shared* budget across every attempt so a product can't multiply its
 * allotted budget just by repeatedly failing the gate. Only an actual gate or review rejection
 * triggers a retry — any other stage-loop outcome (stopped_budget/stopped_iterations/failed) or
 * a resolver failure is a different kind of problem and returns immediately, same as before.
 *
 * `independentReviewer` (added 2026-12-18, optional — omitting it changes nothing, including
 * every existing caller/test): runs once per attempt, right after the stage loop produces a
 * candidate and before the deterministic gate. This exists because the stage loop's own
 * Evaluate is self-graded by the same agent that wrote the code — exactly the bias Anthropic's
 * harness-design article names directly ("out of the box, Claude is a poor QA agent... talks
 * itself into approving bad work") — and the deterministic gate only checks the narrow set of
 * behaviors the mold encodes, not code quality or security. Unlike a gate rejection, a review
 * isn't drawn from held-out data, so its failureReason is fed back to the next attempt in full —
 * matching the generator/evaluator feedback loop both articles describe, rather than the gate's
 * own deliberately blunt signal.
 */

import { randomUUID } from "node:crypto";
import { runGate } from "../checks/gate.js";
import type { CheckCase } from "../checks/gate.js";
import { Ledger } from "../stageLoop/ledger.js";
import { runStageLoop } from "../stageLoop/loop.js";
import type { StageLoopConfig, StageRunner } from "../stageLoop/types.js";
import type { ReleaseLog } from "./releaseLog.js";
import type { CandidateResolver, ReleaseOutcome } from "./types.js";

export async function runRelease(opts: {
  productId: string;
  moldVersion: string;
  runner: StageRunner;
  ledger: Ledger;
  config: StageLoopConfig;
  checks: CheckCase[];
  resolveCandidate: CandidateResolver;
  /** Extra attempts allowed after a gate rejection, on top of the first. 0 (default) means no
   * retry: one gate rejection is final, same behavior as before this option existed. */
  maxGateRejectionRetries?: number;
  /** Optional independent reviewer — see this file's header. Omitting it (the default) skips
   * this step entirely; every existing caller keeps its exact prior behavior. */
  independentReviewer?: StageRunner;
  runId?: string;
  /** Optional: one row appended per completion — what RELEASES.md cites, and what watching
   * (solution/architecture.md section 10) scans for a gate rejection or budget trip recurring
   * across builds. Omitting it changes nothing else about this function's behavior. */
  releaseLog?: ReleaseLog;
  /** Optional: called at the two real phase boundaries a caller might want to surface (e.g. an
   * order's own state — src/pipeline/releaseJob.ts). "stage_loop_running" fires at the start of
   * every attempt, including a retry's; "gate_running" fires once the stage loop has produced a
   * candidate and it resolved, right before the gate's checks run. Omitting it changes nothing
   * else about this function's behavior. */
  onPhase?: (phase: "stage_loop_running" | "gate_running", attempt: number) => void;
}): Promise<ReleaseOutcome> {
  const { productId, moldVersion, runner, ledger, config, checks, resolveCandidate } = opts;
  const baseRunId = opts.runId ?? randomUUID();
  const maxGateRejectionRetries = opts.maxGateRejectionRetries ?? 0;
  const totalAttempts = maxGateRejectionRetries + 1;

  const finish = (outcome: ReleaseOutcome): ReleaseOutcome => {
    opts.releaseLog?.append({
      timestamp: new Date().toISOString(),
      productId,
      moldVersion,
      status: outcome.status,
      attemptsUsed: outcome.attemptsUsed,
      releasedCommit: outcome.releasedCommit,
      resolverError: outcome.resolverError,
    });
    return outcome;
  };

  let cumulativeCostUsd = 0;
  // Carried into the *next* attempt's Analyse only — never read back within the same attempt.
  let priorFailedRuleTags: string[] | undefined;
  let priorReviewFeedback: string | undefined;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    // Attempt 1 gets the full configured budget, exactly as before this retry loop existed.
    // A later attempt gets whatever's left — the budget is shared across all attempts, never
    // reset, so repeated gate rejections can't multiply the product's allotted spend.
    const budgetUsd = attempt === 1 ? config.budgetUsd : config.budgetUsd - cumulativeCostUsd;
    if (attempt > 1 && budgetUsd <= 0) {
      return finish({
        status: "stopped_budget",
        stageLoop: {
          status: "stopped_budget",
          totalCostUsd: cumulativeCostUsd,
          loopIterationsUsed: 0,
          stopReason: `no budget left for a retry attempt after ${attempt - 1} gate rejection(s)`,
        },
        attemptsUsed: attempt - 1,
      });
    }

    opts.onPhase?.("stage_loop_running", attempt);

    const runId = `${baseRunId}-attempt-${attempt}`;
    const stageLoop = await runStageLoop({
      productId,
      moldVersion,
      runner,
      ledger,
      config: { ...config, budgetUsd },
      runId,
      // What a retry carries: how many times this has already been rejected, which mold rule
      // category a failing gate check exercised (never the specific check or its literal
      // values), and an independent review's own failure reason in full (not held-out, so
      // nothing to withhold) — see this file's header comment for why each of these is shaped
      // the way it is.
      analyseInput:
        attempt > 1
          ? {
              priorGateRejections: attempt - 1,
              ...(priorFailedRuleTags && priorFailedRuleTags.length > 0 ? { failedRuleTags: priorFailedRuleTags } : {}),
              ...(priorReviewFeedback ? { priorReviewFeedback } : {}),
            }
          : undefined,
    });
    cumulativeCostUsd += stageLoop.totalCostUsd;

    if (stageLoop.status !== "ready_for_gate" || !stageLoop.candidate) {
      // No candidate exists — the gate has nothing to check, and this isn't a gate rejection, so
      // the retry policy doesn't apply. Whatever the stage loop's own status says is final.
      return finish({ status: stageLoop.status, stageLoop, attemptsUsed: attempt });
    }

    const candidate = stageLoop.candidate;

    if (opts.independentReviewer) {
      const reviewStartedAt = new Date().toISOString();
      const review = await opts.independentReviewer({
        productId,
        moldVersion,
        stage: "review",
        loopIteration: stageLoop.loopIterationsUsed,
        input: { commit: candidate.commit },
      });
      cumulativeCostUsd += review.costUsd;
      ledger.append({
        runId,
        product: productId,
        moldVersion,
        stage: "review",
        loopIteration: stageLoop.loopIterationsUsed,
        harness: review.harness,
        model: review.model,
        tokensIn: review.tokensIn,
        tokensOut: review.tokensOut,
        costUsd: review.costUsd,
        startedAt: reviewStartedAt,
        endedAt: new Date().toISOString(),
        outcome: review.outcome,
        commit: candidate.commit,
      });

      if (review.outcome !== "pass") {
        priorFailedRuleTags = undefined;
        priorReviewFeedback = review.failureReason ?? "the independent reviewer failed the candidate with no reason given";
        if (attempt === totalAttempts) {
          return finish({
            status: "rejected_by_review",
            stageLoop,
            reviewFailureReason: priorReviewFeedback,
            attemptsUsed: attempt,
          });
        }
        // Loop again for a fresh attempt, carrying the review's own reason forward — see this
        // file's header comment for why that's safe to hand back in full, unlike a gate
        // rejection's withheld detail.
        continue;
      }
    }

    const startedAt = new Date().toISOString();

    let decideFn;
    try {
      decideFn = await resolveCandidate(candidate, productId);
    } catch (error) {
      const endedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      ledger.append({
        runId,
        product: productId,
        moldVersion,
        stage: "gate",
        loopIteration: stageLoop.loopIterationsUsed,
        harness: "checks-gate",
        model: "none",
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        startedAt,
        endedAt,
        outcome: "error",
        commit: candidate.commit,
      });
      // A resolver failure is a tooling problem, not a gate rejection — it doesn't earn a retry.
      return finish({ status: "failed", stageLoop, resolverError: message, attemptsUsed: attempt });
    }

    opts.onPhase?.("gate_running", attempt);

    const gate = await runGate(decideFn, checks);
    const endedAt = new Date().toISOString();

    // The gate itself is deterministic checks against pure functions — no model call, so zero
    // cost/tokens, same reasoning as the policy engine itself (architecture.md: "date arithmetic
    // and refund amounts do not [need a model]").
    ledger.append({
      runId,
      product: productId,
      moldVersion,
      stage: "gate",
      loopIteration: stageLoop.loopIterationsUsed,
      harness: "checks-gate",
      model: "none",
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      startedAt,
      endedAt,
      outcome: gate.pass ? "pass" : "fail",
      commit: candidate.commit,
    });

    if (gate.pass) {
      return finish({
        status: "released",
        stageLoop,
        gate,
        releasedCommit: candidate.commit,
        releasedDecide: decideFn,
        attemptsUsed: attempt,
      });
    }

    if (attempt === totalAttempts) {
      // Retries exhausted: a mold version that keeps failing the gate after several independent
      // attempts is a signal for a person (section 10's watching), not another autonomous retry.
      return finish({ status: "rejected_by_gate", stageLoop, gate, attemptsUsed: attempt });
    }
    // Otherwise: loop again for a fresh, independent attempt — carrying forward only the failed
    // checks' rule tags (never the specific check or its literal values), per this file's
    // header comment. Clear any stale review feedback: this rejection came from the gate, not
    // the reviewer, so the next attempt shouldn't see a prior review's reason that no longer
    // applies.
    priorFailedRuleTags = [...new Set(gate.results.filter((r) => !r.pass).flatMap((r) => r.ruleTags ?? []))].sort();
    priorReviewFeedback = undefined;
  }

  // Unreachable — the loop above always returns by its final iteration.
  throw new Error("runRelease: exhausted attempts without returning");
}
