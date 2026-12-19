import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailChecks } from "../checks/haldenTrailChecks.js";
import { Ledger } from "../stageLoop/ledger.js";
import { noRunner } from "../stageLoop/noRunner.js";
import type { StageRunner, StageRunResult } from "../stageLoop/types.js";
import { ReleaseLog } from "./releaseLog.js";
import { noResolver } from "./noResolver.js";
import { runRelease } from "./orchestrate.js";
import type { CandidateResolver } from "./types.js";

function newLedger(): { ledger: Ledger; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "release-test-"));
  return { ledger: new Ledger(join(dir, "product.jsonl")), dir };
}

function newReleaseLog(): { releaseLog: ReleaseLog; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "release-log-test-"));
  return { releaseLog: new ReleaseLog(join(dir, "releases.jsonl")), dir };
}

function stageResult(overrides: Partial<StageRunResult>): StageRunResult {
  return {
    harness: "fake",
    model: "fake-model",
    tokensIn: 100,
    tokensOut: 100,
    costUsd: 0.01,
    outcome: "pass",
    output: {},
    ...overrides,
  };
}

const passingRunner: StageRunner = async (req) => {
  if (req.stage === "implement") return stageResult({ commit: "commit-good" });
  return stageResult({});
};

test("happy path: gate passes, status released, a gate row is appended to the ledger", async () => {
  const { ledger, dir } = newLedger();
  try {
    const resolveCandidate: CandidateResolver = async () => decide; // the real engine
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
    });
    assert.equal(outcome.status, "released");
    assert.equal(outcome.releasedCommit, "commit-good");
    assert.equal(outcome.gate?.pass, true);

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 1);
    assert.equal(gateRows[0]?.outcome, "pass");
    assert.equal(gateRows[0]?.commit, "commit-good");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate rejects a broken candidate: status rejected_by_gate, not released", async () => {
  const { ledger, dir } = newLedger();
  try {
    // A deliberately broken "candidate": R11 hand-to-person never implemented.
    const brokenDecide: typeof decide = (mold, facts) => {
      const result = decide(mold, { ...facts, isInjurySafetyIssue: false, customerReturnCountInWindow: 0 });
      return result;
    };
    const resolveCandidate: CandidateResolver = async () => brokenDecide;
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
    });
    assert.equal(outcome.status, "rejected_by_gate");
    assert.equal(outcome.releasedCommit, undefined);
    assert.equal(outcome.gate?.pass, false);
    assert.ok(outcome.gate?.results.some((r) => !r.pass && r.id.toUpperCase().includes("E8")));

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 1);
    assert.equal(gateRows[0]?.outcome, "fail");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("candidate can't be resolved: status failed, no fabricated gate pass, an error row is logged", async () => {
  const { ledger, dir } = newLedger();
  try {
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate: noResolver,
    });
    assert.equal(outcome.status, "failed");
    assert.ok(outcome.resolverError?.includes("No checkout/build pipeline"));
    assert.equal(outcome.gate, undefined);

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 1);
    assert.equal(gateRows[0]?.outcome, "error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stage loop never reaches ready_for_gate: gate never runs, status passed through unchanged", async () => {
  const { ledger, dir } = newLedger();
  try {
    let resolverCalled = false;
    const resolveCandidate: CandidateResolver = async () => {
      resolverCalled = true;
      return decide;
    };
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: noRunner, // errors immediately -> stage loop status "failed", never ready_for_gate
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
    });
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.attemptsUsed, 1, "a non-gate failure never earns a retry");
    assert.equal(resolverCalled, false, "the gate must never run when there is no candidate");
    assert.equal(ledger.readAll().filter((r) => r.stage === "gate").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Retrying after a gate rejection (solution/architecture.md section 4) ---

test("gate rejection retry: fails once, then released on a fresh attempt — carrying only the failed rule tags forward, never a check id or literal value", async () => {
  const { ledger, dir } = newLedger();
  try {
    const seenAnalyseInputs: unknown[] = [];
    const runner: StageRunner = async (req) => {
      if (req.stage === "analyse") seenAnalyseInputs.push(req.input);
      if (req.stage === "implement") return stageResult({ commit: `commit-${req.loopIteration}` });
      return stageResult({});
    };

    let resolveCalls = 0;
    const resolveCandidate: CandidateResolver = async () => {
      resolveCalls += 1;
      // Broken on the first attempt only (R11 neutralized); correct from the second attempt on.
      if (resolveCalls === 1) {
        const broken: typeof decide = (mold, facts) =>
          decide(mold, { ...facts, isInjurySafetyIssue: false, customerReturnCountInWindow: 0 });
        return broken;
      }
      return decide;
    };

    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
      maxGateRejectionRetries: 1,
    });

    assert.equal(outcome.status, "released");
    assert.equal(outcome.attemptsUsed, 2);
    assert.equal(resolveCalls, 2);

    // The second attempt's Analyse saw the attempt count and which mold rule a failing check
    // exercised (R11 — both E8 and E10 are tagged R11) — never a check's id, description, or any
    // literal input/expected value (CheckResult.reason, e.g. "amountCents=6000").
    assert.deepEqual(seenAnalyseInputs, [undefined, { priorGateRejections: 1, failedRuleTags: ["R11"] }]);

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 2);
    assert.deepEqual(gateRows.map((r) => r.outcome), ["fail", "pass"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate rejection retry: exhausted after the configured cap, status rejected_by_gate", async () => {
  const { ledger, dir } = newLedger();
  try {
    const alwaysBroken: typeof decide = (mold, facts) =>
      decide(mold, { ...facts, isInjurySafetyIssue: false, customerReturnCountInWindow: 0 });
    const resolveCandidate: CandidateResolver = async () => alwaysBroken;

    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
      maxGateRejectionRetries: 2,
    });

    assert.equal(outcome.status, "rejected_by_gate");
    assert.equal(outcome.attemptsUsed, 3); // 1 original + 2 retries, all exhausted

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 3);
    assert.ok(gateRows.every((r) => r.outcome === "fail"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate rejection retry: shared budget across attempts stops a retry it can't afford", async () => {
  const { ledger, dir } = newLedger();
  try {
    const alwaysBroken: typeof decide = (mold, facts) =>
      decide(mold, { ...facts, isInjurySafetyIssue: false, customerReturnCountInWindow: 0 });
    const resolveCandidate: CandidateResolver = async () => alwaysBroken;

    // One attempt costs 0.04 (analyse+plan+implement+evaluate @ 0.01 each); a budget of 0.04
    // affords exactly one attempt and nothing left over for a second.
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 0.04 },
      checks: haldenTrailChecks,
      resolveCandidate,
      maxGateRejectionRetries: 2,
    });

    assert.equal(outcome.status, "stopped_budget");
    assert.equal(outcome.attemptsUsed, 1);

    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 1, "only the one affordable attempt reached the gate");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Independent reviewer (added 2026-12-18 — see this file's header for why) ---

test("omitting independentReviewer changes nothing: no review ledger row, same released outcome as before this option existed", async () => {
  const { ledger, dir } = newLedger();
  try {
    const resolveCandidate: CandidateResolver = async () => decide;
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
    });
    assert.equal(outcome.status, "released");
    assert.equal(ledger.readAll().filter((r) => r.stage === "review").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("independent reviewer rejects a candidate before the gate ever sees it — resolveCandidate and the gate are never called", async () => {
  const { ledger, dir } = newLedger();
  try {
    let resolveCalls = 0;
    const resolveCandidate: CandidateResolver = async () => {
      resolveCalls += 1;
      return decide;
    };
    const independentReviewer: StageRunner = async () =>
      stageResult({ outcome: "fail", failureReason: "the diff swallows a thrown error without logging it" });

    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
      independentReviewer,
    });

    assert.equal(outcome.status, "rejected_by_review");
    assert.equal(outcome.reviewFailureReason, "the diff swallows a thrown error without logging it");
    assert.equal(resolveCalls, 0, "the gate's own resolveCandidate must never run once review has rejected the candidate");
    assert.equal(ledger.readAll().filter((r) => r.stage === "gate").length, 0);
    const reviewRows = ledger.readAll().filter((r) => r.stage === "review");
    assert.equal(reviewRows.length, 1);
    assert.equal(reviewRows[0]!.outcome, "fail");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("independent reviewer retry: rejects once with its real reason carried forward in full, then passes and the gate runs normally", async () => {
  const { ledger, dir } = newLedger();
  try {
    const seenAnalyseInputs: unknown[] = [];
    const runner: StageRunner = async (req) => {
      if (req.stage === "analyse") seenAnalyseInputs.push(req.input);
      if (req.stage === "implement") return stageResult({ commit: `commit-${req.loopIteration}` });
      return stageResult({});
    };
    const resolveCandidate: CandidateResolver = async () => decide;

    let reviewCalls = 0;
    const independentReviewer: StageRunner = async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return stageResult({ outcome: "fail", failureReason: "found a hardcoded secret in the diff" });
      }
      return stageResult({});
    };

    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
      independentReviewer,
      maxGateRejectionRetries: 1,
    });

    assert.equal(outcome.status, "released");
    assert.equal(outcome.attemptsUsed, 2);
    assert.equal(reviewCalls, 2);
    // Unlike a gate rejection, an independent review's own reason isn't held-out data — it's
    // safe to hand back in full, and this is what makes the retry actually able to fix it.
    assert.deepEqual(seenAnalyseInputs, [
      undefined,
      { priorGateRejections: 1, priorReviewFeedback: "found a hardcoded secret in the diff" },
    ]);

    const reviewRows = ledger.readAll().filter((r) => r.stage === "review");
    assert.deepEqual(reviewRows.map((r) => r.outcome), ["fail", "pass"]);
    const gateRows = ledger.readAll().filter((r) => r.stage === "gate");
    assert.equal(gateRows.length, 1, "the gate only ever runs once review has actually passed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Optional releaseLog wiring (solution/architecture.md section 10: watching reads this) ---

test("a supplied releaseLog gets exactly one row per runRelease completion, matching the returned outcome", async () => {
  const { ledger, dir } = newLedger();
  const { releaseLog, dir: logDir } = newReleaseLog();
  try {
    const resolveCandidate: CandidateResolver = async () => decide;
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
      releaseLog,
    });

    const rows = releaseLog.readAll();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, outcome.status);
    assert.equal(rows[0]?.productId, "halden-trail");
    assert.equal(rows[0]?.moldVersion, "halden-trail-v1");
    assert.equal(rows[0]?.releasedCommit, outcome.releasedCommit);
    assert.equal(rows[0]?.attemptsUsed, outcome.attemptsUsed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(logDir, { recursive: true, force: true });
  }
});

test("omitting releaseLog changes nothing about runRelease's own behavior", async () => {
  const { ledger, dir } = newLedger();
  try {
    const resolveCandidate: CandidateResolver = async () => decide;
    const outcome = await runRelease({
      productId: "halden-trail",
      moldVersion: "halden-trail-v1",
      runner: passingRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
      checks: haldenTrailChecks,
      resolveCandidate,
    });
    assert.equal(outcome.status, "released");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
