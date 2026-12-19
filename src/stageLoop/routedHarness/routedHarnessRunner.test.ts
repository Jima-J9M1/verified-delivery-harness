/**
 * Tests the runner's orchestration (building the pi invocation, reading routed-harness's own
 * trace files back, deciding the outcome) against a scripted fake process — no real `pi`, no
 * provider credentials. The fake process writes decisions.jsonl/receipt.json into
 * options.env.ROUTER_TRACE_DIR itself, exactly like the real plugin would, so the runner's own
 * file-reading code is exercised for real.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRoutedHarnessRunner } from "./routedHarnessRunner.js";
import type { GitRunner, ProcessResult, ProcessRunner, RoutedHarnessConfig } from "./types.js";
import type { StageRunRequest } from "../types.js";

function baseConfig(dir: string): RoutedHarnessConfig {
  return {
    piCommand: ["pi"],
    pluginEntryPath: "/fake/plugin/src/index.ts",
    policyPath: "/fake/plugin/policy.yaml",
    modelsPath: "/fake/configs/models-simhours.yaml",
    startingModel: "simhours/PLACEHOLDER-cheap",
    workDir: join(dir, "work"),
    traceDirBase: join(dir, "traces"),
  };
}

function writeFixtureTrace(traceDir: string, opts: { byModel: Record<string, { calls: number; tokens: number; cost: number }>; paid: number; usageLines: string[] }): void {
  mkdirSync(traceDir, { recursive: true });
  writeFileSync(
    join(traceDir, "receipt.json"),
    JSON.stringify({
      calls: 1,
      switches: 0,
      effortRaises: 0,
      byModel: opts.byModel,
      paid: opts.paid,
      piReportedCost: opts.paid,
      listCost: opts.paid,
      cacheHitRate: 0,
      configACost: opts.paid,
      savingVsA: 0,
      rules: {},
      off: false,
    }),
  );
  writeFileSync(join(traceDir, "decisions.jsonl"), opts.usageLines.join("\n") + "\n");
}

function stdoutWithFinalAssistant(text: string): string {
  return [
    JSON.stringify({ type: "session", id: "s1" }),
    JSON.stringify({ type: "agent_start" }),
    JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }] } }),
    JSON.stringify({ type: "agent_settled", aborted: false }),
  ].join("\n");
}

const baseRequest: StageRunRequest = {
  productId: "halden-trail",
  moldVersion: "halden-trail-v1",
  stage: "analyse",
  loopIteration: 1,
  input: { some: "input" },
};

test("happy path: parses STAGE_RESULT pass, reads receipt.json/decisions.jsonl, builds the right pi invocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    let capturedCommand: string | undefined;
    let capturedArgs: string[] | undefined;
    let capturedEnv: NodeJS.ProcessEnv | undefined;

    const processRunner: ProcessRunner = async (command, args, options) => {
      capturedCommand = command;
      capturedArgs = args;
      capturedEnv = options.env;
      const traceDir = options.env.ROUTER_TRACE_DIR as string;
      writeFixtureTrace(traceDir, {
        byModel: { "simhours/PLACEHOLDER-cheap": { calls: 1, tokens: 150, cost: 0.002 } },
        paid: 0.002,
        usageLines: [JSON.stringify({ ev: "usage", input: 100, cacheRead: 0, output: 50 })],
      });
      const result: ProcessResult = {
        stdout: stdoutWithFinalAssistant('Done.\nSTAGE_RESULT: {"outcome":"pass","output":{"breakdown":["step 1"]}}'),
        stderr: "",
        exitCode: 0,
      };
      return result;
    };

    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);

    assert.equal(result.outcome, "pass");
    assert.equal(result.harness, "routed-harness");
    assert.equal(result.model, "simhours/PLACEHOLDER-cheap");
    assert.equal(result.tokensIn, 100);
    assert.equal(result.tokensOut, 50);
    assert.equal(result.costUsd, 0.002);
    assert.deepEqual(result.output, { breakdown: ["step 1"] });
    assert.equal(result.commit, undefined, "commit is only ever set for the implement stage");

    assert.equal(capturedCommand, "pi");
    assert.ok(capturedArgs?.includes("--extension"));
    assert.ok(capturedArgs?.includes(config.pluginEntryPath));
    assert.ok(capturedArgs?.includes("--model"));
    assert.ok(capturedArgs?.includes(config.startingModel));
    assert.ok(capturedArgs?.includes("--print"));
    assert.ok(capturedArgs?.includes("--no-session"));
    assert.equal(capturedEnv?.ROUTER_POLICY, config.policyPath);
    assert.equal(capturedEnv?.ROUTER_MODELS, config.modelsPath);
    assert.equal(capturedEnv?.ROUTER_TASK_ID, "halden-trail:analyse:1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a reported fail carries the reason through as failureReason", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async (_command, _args, options) => {
      writeFixtureTrace(options.env.ROUTER_TRACE_DIR as string, {
        byModel: { "simhours/PLACEHOLDER-cheap": { calls: 1, tokens: 10, cost: 0 } },
        paid: 0,
        usageLines: [],
      });
      return {
        stdout: stdoutWithFinalAssistant('STAGE_RESULT: {"outcome":"fail","reason":"npm test exited 1: 2 failing"}'),
        stderr: "",
        exitCode: 0,
      };
    };
    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);
    assert.equal(result.outcome, "fail");
    assert.equal(result.failureReason, "npm test exited 1: 2 failing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no STAGE_RESULT line in the final message: outcome error, never a guessed pass", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async () => ({
      stdout: stdoutWithFinalAssistant("I think I'm done, looks good!"),
      stderr: "",
      exitCode: 0,
    });
    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);
    assert.equal(result.outcome, "error");
    assert.ok(result.failureReason?.includes("STAGE_RESULT"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no completed assistant message at all: outcome error, stderr tail included", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async () => ({
      stdout: JSON.stringify({ type: "session", id: "s1" }),
      stderr: "fatal: provider auth failed",
      exitCode: 1,
    });
    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);
    assert.equal(result.outcome, "error");
    assert.ok(result.failureReason?.includes("provider auth failed"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the process could not even be started: outcome error, not a crash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async () => {
      throw new Error("ENOENT: pi not found on PATH");
    };
    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);
    assert.equal(result.outcome, "error");
    assert.ok(result.failureReason?.includes("ENOENT"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("implement: commit is set only when git HEAD actually advanced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async (_command, _args, options) => {
      writeFixtureTrace(options.env.ROUTER_TRACE_DIR as string, {
        byModel: { "simhours/PLACEHOLDER-cheap": { calls: 1, tokens: 10, cost: 0.001 } },
        paid: 0.001,
        usageLines: [],
      });
      return { stdout: stdoutWithFinalAssistant('STAGE_RESULT: {"outcome":"pass"}'), stderr: "", exitCode: 0 };
    };

    let call = 0;
    const heads = ["sha-before", "sha-after"];
    const gitRunner: GitRunner = async () => {
      const head = heads[call] ?? heads[heads.length - 1];
      call += 1;
      return head;
    };

    const runner = createRoutedHarnessRunner(config, { processRunner, gitRunner });
    const implementRequest: StageRunRequest = { ...baseRequest, stage: "implement" };
    const result = await runner(implementRequest);
    assert.equal(result.outcome, "pass");
    assert.equal(result.commit, "sha-after");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("implement: no commit when HEAD didn't move — the stage loop already treats this as a failure", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async (_command, _args, options) => {
      writeFixtureTrace(options.env.ROUTER_TRACE_DIR as string, {
        byModel: { "simhours/PLACEHOLDER-cheap": { calls: 1, tokens: 10, cost: 0 } },
        paid: 0,
        usageLines: [],
      });
      return { stdout: stdoutWithFinalAssistant('STAGE_RESULT: {"outcome":"pass"}'), stderr: "", exitCode: 0 };
    };
    const gitRunner: GitRunner = async () => "sha-unchanged";
    const runner = createRoutedHarnessRunner(config, { processRunner, gitRunner });
    const implementRequest: StageRunRequest = { ...baseRequest, stage: "implement" };
    const result = await runner(implementRequest);
    assert.equal(result.outcome, "pass");
    assert.equal(result.commit, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing receipt.json (plugin never loaded): model unknown, cost 0, outcome still follows STAGE_RESULT", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routed-harness-test-"));
  try {
    const config = baseConfig(dir);
    const processRunner: ProcessRunner = async () => ({
      // No fixture trace files written at all — simulates the plugin never having loaded.
      stdout: stdoutWithFinalAssistant('STAGE_RESULT: {"outcome":"pass"}'),
      stderr: "",
      exitCode: 0,
    });
    const runner = createRoutedHarnessRunner(config, { processRunner });
    const result = await runner(baseRequest);
    assert.equal(result.outcome, "pass");
    assert.equal(result.model, "unknown");
    assert.equal(result.costUsd, 0);
    assert.equal(result.tokensIn, 0);
    assert.equal(result.tokensOut, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
