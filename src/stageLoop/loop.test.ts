import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "./ledger.js";
import { runStageLoop } from "./loop.js";
import { noRunner } from "./noRunner.js";
import type { StageRunner, StageRunResult } from "./types.js";

function newLedger(): { ledger: Ledger; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "stage-loop-test-"));
  return { ledger: new Ledger(join(dir, "product.jsonl")), dir };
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

test("happy path: every stage passes on the first iteration", async () => {
  const { ledger, dir } = newLedger();
  try {
    const runner: StageRunner = async (req) => {
      if (req.stage === "implement") return stageResult({ commit: "abc123" });
      return stageResult({});
    };
    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    });
    assert.equal(outcome.status, "ready_for_gate");
    assert.equal(outcome.candidate?.commit, "abc123");
    assert.equal(outcome.loopIterationsUsed, 1);
    assert.ok(Math.abs(outcome.totalCostUsd - 0.04) < 1e-9); // analyse+plan+implement+evaluate

    const rows = ledger.readAll();
    assert.deepEqual(
      rows.map((r) => r.stage),
      ["analyse", "plan", "implement", "evaluate"],
    );
    assert.ok(rows.every((r) => r.outcome === "pass"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluate fails twice, then passes on the third iteration: loops back to plan, not analyse", async () => {
  const { ledger, dir } = newLedger();
  try {
    let evaluateCalls = 0;
    const planInputs: unknown[] = [];
    const runner: StageRunner = async (req) => {
      if (req.stage === "plan") {
        planInputs.push(req.input);
        return stageResult({});
      }
      if (req.stage === "implement") return stageResult({ commit: `commit-${req.loopIteration}` });
      if (req.stage === "evaluate") {
        evaluateCalls += 1;
        if (evaluateCalls < 3) return stageResult({ outcome: "fail", failureReason: `attempt ${evaluateCalls} failed` });
        return stageResult({});
      }
      return stageResult({});
    };

    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    });

    assert.equal(outcome.status, "ready_for_gate");
    assert.equal(outcome.candidate?.commit, "commit-3");
    assert.equal(outcome.loopIterationsUsed, 3);

    // analyse(1) + 3 * (plan, implement, evaluate) = 10 rows, including the two failed iterations.
    const rows = ledger.readAll();
    assert.equal(rows.length, 10);
    assert.equal(rows.filter((r) => r.outcome === "fail").length, 2);

    // Plan's second and third calls got the prior evaluate failure as feedback, not a blank retry.
    assert.equal(planInputs.length, 3);
    assert.ok(typeof planInputs[1] === "object" && planInputs[1] !== null && "evaluateFailure" in planInputs[1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stops on the iteration cap when evaluate never passes", async () => {
  const { ledger, dir } = newLedger();
  try {
    const runner: StageRunner = async (req) => {
      if (req.stage === "implement") return stageResult({ commit: "never-used" });
      if (req.stage === "evaluate") return stageResult({ outcome: "fail", failureReason: "always fails" });
      return stageResult({});
    };
    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 3, budgetUsd: 100 },
    });
    assert.equal(outcome.status, "stopped_iterations");
    assert.equal(outcome.loopIterationsUsed, 3);
    assert.equal(ledger.readAll().length, 1 + 3 * 3); // analyse + 3 * (plan, implement, evaluate)
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stops on the budget cap before looping forever", async () => {
  const { ledger, dir } = newLedger();
  try {
    const runner: StageRunner = async (req) => {
      if (req.stage === "implement") return stageResult({ commit: "x", costUsd: 1 });
      if (req.stage === "evaluate") return stageResult({ outcome: "fail", failureReason: "always fails", costUsd: 1 });
      return stageResult({ costUsd: 1 });
    };
    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      // Budget runs out partway through iteration 2 (analyse=1, iter1: plan+impl+eval=3 -> total 4,
      // iter2 plan=1 -> total 5 > budgetUsd 4.5).
      config: { maxLoopIterations: 10, budgetUsd: 4.5 },
    });
    assert.equal(outcome.status, "stopped_budget");
    assert.ok(outcome.totalCostUsd > 4.5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the honest no-op runner fails immediately rather than fabricating a pass", async () => {
  const { ledger, dir } = newLedger();
  try {
    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner: noRunner,
      ledger,
      config: { maxLoopIterations: 5, budgetUsd: 10 },
    });
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.totalCostUsd, 0);
    const rows = ledger.readAll();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stage, "analyse");
    assert.equal(rows[0].outcome, "error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluate passing with no commit from implement is a failure, not a false release", async () => {
  const { ledger, dir } = newLedger();
  try {
    const runner: StageRunner = async (req) => {
      if (req.stage === "implement") return stageResult({}); // no commit set
      return stageResult({});
    };
    const outcome = await runStageLoop({
      productId: "p1",
      moldVersion: "halden-trail-v1",
      runner,
      ledger,
      config: { maxLoopIterations: 2, budgetUsd: 10 },
    });
    assert.equal(outcome.status, "failed");
    assert.match(outcome.stopReason ?? "", /no commit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("zero budget cannot start even the first billable stage",async () => {
  const {ledger,dir} = newLedger();
  try {
    let calls = 0;
    const result = await runStageLoop({productId:"p",moldVersion:"v1",ledger,
      config:{maxLoopIterations:1,budgetUsd:0},runner:async()=>{calls++;return stageResult({})}});
    assert.equal(result.status,"stopped_budget");
    assert.equal(calls,0);
  } finally {rmSync(dir,{recursive:true,force:true})}
});
