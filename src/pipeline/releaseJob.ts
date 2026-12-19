/**
 * The background job that takes over once discovery moves an order to `building`: runs the
 * stage loop through the gate (src/release/orchestrate.ts's `runRelease`, which also runs the
 * optional independent reviewer in between, when `independentReviewer` is configured — see
 * orchestrate.ts's header), and — once the gate actually passes — hands the result straight to
 * deployment (deploymentJob.ts). Records the real outcome onto the order record `order_status`
 * reads at every step.
 *
 * `order_status`'s own states move as the real work progresses, driven by `runRelease`'s
 * `onPhase` hook (never a timer or a guess): `building`/`stage_loop_running` while
 * analyse/plan/implement/evaluate run, `testing`/`gate_running` once a candidate exists,
 * resolves, and the independent checks are running against it, then one of:
 *   - deployment takes over (deploymentJob.ts) — the gate passed, and `runDeploymentJob` carries
 *     the order the rest of the way to `deploying` then `live`, or `failed` if the candidate
 *     doesn't pass its health check.
 *   - `failed`/`review_rejected` — the independent reviewer rejected the candidate (its own
 *     reason in the note), before the gate or `resolveCandidate` ever ran.
 *   - `failed`/`gate_rejected` — the gate rejected the candidate (checks named in the note), the
 *     stage loop stopped on its budget/iteration cap, a candidate couldn't be resolved, or no
 *     check battery is registered for this product_id at all (see src/checks/registry.ts).
 *
 * `runner`/`resolveCandidate` default to the honest `noRunner`/`noResolver`, and
 * `independentReviewer` defaults to unset (skipped entirely) — real implementations of all three
 * exist (routedHarnessRunner.ts, processCandidateResolver.ts) and are wired as real defaults for
 * Friday's non-Halden-Trail path by `index.ts`'s `productHome` object, once a real cloned workDir
 * exists for that order.
 */

import { randomUUID } from "node:crypto";
import type { CheckCase } from "../checks/gate.js";
import { noResolver } from "../release/noResolver.js";
import { runRelease } from "../release/orchestrate.js";
import { ReleaseLog } from "../release/releaseLog.js";
import type { CandidateResolver } from "../release/types.js";
import { noRunner } from "../stageLoop/noRunner.js";
import { Ledger } from "../stageLoop/ledger.js";
import type { StageLoopConfig, StageRunner } from "../stageLoop/types.js";
import type { OrderStore } from "../orders.js";
import type { Mold } from "../policy/types.js";
import type { Services } from "../services/types.js";
import type { VersionRegistry } from "../traffic/versionRegistry.js";
import { deploymentJobPaths, runDeploymentJob } from "./deploymentJob.js";

export interface ReleaseJobPaths {
  ledgerPath: string;
  releaseLogPath: string;
}

export function releaseJobPaths(dataDir: string, productId: string): ReleaseJobPaths {
  return {
    ledgerPath: `${dataDir}/ledger/${productId}.jsonl`,
    releaseLogPath: `${dataDir}/releases/${productId}.jsonl`,
  };
}

export type ChecksRegistry = Record<string, CheckCase[]>;

export interface ReleaseJobDeps {
  runner: StageRunner;
  resolveCandidate: CandidateResolver;
  config: StageLoopConfig;
  maxGateRejectionRetries?: number;
  /** Optional independent reviewer — see orchestrate.ts's header. Omitting it (the default)
   * changes nothing else about this job. */
  independentReviewer?: StageRunner;
}

export const defaultReleaseJobDeps: ReleaseJobDeps = {
  runner: noRunner,
  resolveCandidate: noResolver,
  config: { maxLoopIterations: 4, budgetUsd: 5 },
};

export async function runReleaseJob(opts: {
  orderId: string;
  productId: string;
  mold: Mold;
  orders: OrderStore;
  checksRegistry: ChecksRegistry;
  paths: ReleaseJobPaths;
  deps?: ReleaseJobDeps;
  registry: VersionRegistry;
  buildServicesForProduct: (productId: string) => Services;
  dataDir: string;
}): Promise<void> {
  const { orderId, productId, mold, orders, checksRegistry, paths, registry, buildServicesForProduct, dataDir } = opts;
  const moldVersion = mold.version;
  const deps = opts.deps ?? defaultReleaseJobDeps;

  const checks = checksRegistry[productId];
  if (!checks?.length) {
    orders.update(orderId, {
      state: "failed",
      stage: "no_checks_registered",
      note:
        `No check battery is registered for product_id "${productId}" (src/checks/registry.ts)` +
        " — refusing to run the gate with nothing to check a candidate against.",
    });
    return;
  }

  orders.update(orderId, {
    state: "building",
    stage: "stage_loop_running",
    note: "Running the stage loop (analyse -> plan -> implement -> evaluate) to build the candidate.",
  });

  const ledger = new Ledger(paths.ledgerPath);
  const releaseLog = new ReleaseLog(paths.releaseLogPath);

  let outcome;
  try {
    outcome = await runRelease({
      productId,
      moldVersion,
      runner: deps.runner,
      ledger,
      config: deps.config,
      checks,
      resolveCandidate: deps.resolveCandidate,
      maxGateRejectionRetries: deps.maxGateRejectionRetries,
      independentReviewer: deps.independentReviewer,
      runId: randomUUID(),
      releaseLog,
      onPhase: (phase) => {
        if (phase === "stage_loop_running") {
          orders.update(orderId, {
            state: "building",
            stage: "stage_loop_running",
            note: "Running the stage loop (analyse -> plan -> implement -> evaluate) to build the candidate.",
          });
        } else {
          orders.update(orderId, {
            state: "testing",
            stage: "gate_running",
            note: "Stage loop produced a candidate; running the independent gate checks against it.",
          });
        }
      },
    });
  } catch (error) {
    orders.update(orderId, {
      state: "failed",
      stage: "release_job_error",
      note: `Release pipeline threw unexpectedly: ${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }

  if (outcome.status === "released") {
    if (!outcome.releasedDecide || !outcome.releasedCommit) {
      // Shouldn't happen — "released" always carries both — but refuse to deploy nothing rather
      // than crash or silently skip to "live" with no version actually registered.
      orders.update(orderId, {
        state: "failed",
        stage: "release_missing_candidate",
        note: "Gate reported 'released' but no resolved commit/decide was returned with it.",
      });
      return;
    }
    await runDeploymentJob({
      orderId,
      productId,
      moldVersion,
      mold,
      decide: outcome.releasedDecide,
      commit: outcome.releasedCommit,
      orders,
      registry,
      buildServicesForProduct,
      paths: deploymentJobPaths(dataDir, productId, outcome.releasedCommit),
    });
    return;
  }

  if (outcome.status === "rejected_by_gate") {
    const failedChecks = outcome.gate?.results.filter((r) => !r.pass).map((r) => r.id).join(", ") ?? "unknown";
    orders.update(orderId, {
      state: "failed",
      stage: "gate_rejected",
      note: `Gate rejected the candidate after ${outcome.attemptsUsed} attempt(s). Failed checks: ${failedChecks}.`,
    });
    return;
  }

  if (outcome.status === "rejected_by_review") {
    orders.update(orderId, {
      state: "failed",
      stage: "review_rejected",
      note: `The independent reviewer rejected the candidate after ${outcome.attemptsUsed} attempt(s): ${outcome.reviewFailureReason ?? "no reason given"}.`,
    });
    return;
  }

  if (outcome.status === "stopped_budget" || outcome.status === "stopped_iterations") {
    orders.update(orderId, {
      state: "failed",
      stage: `stage_loop_${outcome.status}`,
      note: `Stage loop stopped: ${outcome.stageLoop.stopReason ?? outcome.status}.`,
    });
    return;
  }

  // outcome.status === "failed": either the stage loop itself failed (noRunner's own honest
  // error lands here today), or resolveCandidate threw.
  orders.update(orderId, {
    state: "failed",
    stage: "build_failed",
    note: outcome.resolverError
      ? `Candidate could not be resolved: ${outcome.resolverError}`
      : `Stage loop failed: ${outcome.stageLoop.stopReason ?? "unknown error"}.`,
  });
}
