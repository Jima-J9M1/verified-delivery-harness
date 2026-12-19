/**
 * Types for wiring the stage loop's output into the gate. Design: solution/architecture.md
 * sections 3 and 4 — "a version only becomes releasable after the examiner's independent checks
 * pass, never after self-evaluation alone."
 */

import type { Decide } from "../checks/gate.js";
import type { GateResult } from "../checks/gate.js";
import type { StageLoopOutcome, StageLoopStatus } from "../stageLoop/types.js";

/**
 * The seam between "the stage loop produced a commit" and "the gate needs a callable function
 * to test." Resolving a commit into running code (checkout, build, import) is not this module's
 * job, same reasoning as StageRunner: it's what makes this orchestration testable against a
 * scripted resolver today, before any real checkout/build pipeline exists.
 */
export type CandidateResolver = (
  candidate: { commit: string; output: unknown },
  productId: string,
) => Promise<Decide>;

export type ReleaseStatus = "released" | "rejected_by_gate" | "rejected_by_review" | StageLoopStatus;

export interface ReleaseOutcome {
  status: ReleaseStatus;
  /** The attempt whose outcome this is — i.e. the *last* attempt run, not necessarily the first. */
  stageLoop: StageLoopOutcome;
  /** Set only once the gate actually ran (i.e. the stage loop reached "ready_for_gate", an
   * independentReviewer either wasn't configured or passed, and the candidate resolved). Absent
   * for every StageLoopStatus that never got that far. */
  gate?: GateResult;
  /** Set only when status is "rejected_by_review" — the independent reviewer's own stated
   * reason. Unlike a gate rejection's withheld detail, this is safe to hand back to the next
   * attempt's Analyse in full: a review isn't drawn from held-out test data, so there's nothing
   * to leak (orchestrate.ts's header). */
  reviewFailureReason?: string;
  /** Set only when status is "released". */
  releasedCommit?: string;
  /** Set only when status is "released" — the exact resolved `Decide` the gate just passed.
   * Deployment (src/pipeline/deploymentJob.ts) uses this directly rather than calling
   * resolveCandidate a second time, so "what got deployed" is provably "what passed the gate,"
   * never a fresh resolution that happens to differ. */
  releasedDecide?: Decide;
  /** Why the gate never ran, when the stage loop reached "ready_for_gate" but resolving the
   * candidate itself failed (not a check failure — the candidate couldn't even be loaded). */
  resolverError?: string;
  /** How many full stage-loop attempts actually ran — 1 unless a gate rejection triggered a
   * retry (solution/architecture.md section 4, "Retrying after a gate rejection"). */
  attemptsUsed: number;
}
