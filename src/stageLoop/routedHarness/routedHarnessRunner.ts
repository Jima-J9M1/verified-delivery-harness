/**
 * The real StageRunner: routed-harness (TRP2 Week 1 — Pi + a plugin that picks model/effort per
 * call) actually invoked as a subprocess. Design/decision: todo.md item 4.
 *
 * What's real here: the `pi` invocation (flags confirmed against the installed package's own
 * `--help` and docs/json.md), the STAGE_RESULT protocol Pi's prompt is required to honor
 * (protocol.ts), reading routed-harness's own decisions.jsonl/receipt.json for token/cost
 * attribution (confirmed against that repo's trace/writer.ts and commands/receipt.ts), and
 * reading git HEAD directly for Implement's commit rather than trusting a self-report.
 *
 * What's disclosed, not solved: this has never been run end to end in this environment. Two
 * things are missing, and both are provisioning gaps, not missing code — no provider API key is
 * configured here, and no product repo (todo.md item 3) exists yet for Pi to operate in. Once
 * both exist (the sandbox OCI image, per todo.md item 4's plan), this is the code that runs —
 * nothing here is a stand-in the way src/services/fakeServices.ts or noRunner.ts are. The parts
 * that don't need a live process (prompt building, STAGE_RESULT parsing, usage/receipt parsing)
 * are unit-tested in routedHarnessRunner.test.ts against a scripted fake process; the parts that
 * do (the actual `pi` invocation, provider auth) are not, and can't be without credentials.
 */

import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { StageRunner, StageRunRequest, StageRunResult } from "../types.js";
import { buildStagePrompt, lastAssistantText, modelsUsedLabel, parseStageResult, STAGE_RESULT_PROTOCOL, sumUsageFromDecisionsJsonl } from "./protocol.js";
import { realGitRunner, realProcessRunner } from "./realProcess.js";
import type { GitRunner, ProcessRunner, RoutedHarnessConfig, RoutedHarnessReceipt } from "./types.js";

function errorResult(reason: string): StageRunResult {
  return {
    harness: "routed-harness",
    model: "unknown",
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    outcome: "error",
    failureReason: reason,
    output: undefined,
  };
}

function readReceipt(traceDir: string): RoutedHarnessReceipt | null {
  const path = join(traceDir, "receipt.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as RoutedHarnessReceipt;
  } catch {
    return null;
  }
}

function readDecisionsJsonl(traceDir: string): string[] {
  const path = join(traceDir, "decisions.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n");
}

export function createRoutedHarnessRunner(
  config: RoutedHarnessConfig,
  deps: { processRunner?: ProcessRunner; gitRunner?: GitRunner } = {},
): StageRunner {
  const processRunner = deps.processRunner ?? realProcessRunner;
  const gitRunner = deps.gitRunner ?? realGitRunner;

  return async (request: StageRunRequest): Promise<StageRunResult> => {
    const traceDir = join(
      config.traceDirBase,
      request.productId,
      `${request.stage}-${request.loopIteration}-${randomUUID()}`,
    );
    // Created up front, not left to the plugin, so a crash before session_start still leaves a
    // real (if empty) trace dir rather than a readReceipt() call failing on a missing directory.
    mkdirSync(traceDir, { recursive: true });

    const beforeHead = request.stage === "implement" ? await gitRunner(["rev-parse", "HEAD"], config.workDir) : null;

    const prompt = buildStagePrompt(request);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...config.env,
      ROUTER_TRACE_DIR: traceDir,
      ROUTER_TASK_ID: `${request.productId}:${request.stage}:${request.loopIteration}`,
      ROUTER_POLICY: config.policyPath,
      ROUTER_MODELS: config.modelsPath,
    };

    const [command, ...baseArgs] = config.piCommand;
    const args = [
      ...baseArgs,
      "--print",
      "--mode",
      "json",
      "--no-session",
      "--extension",
      config.pluginEntryPath,
      "--model",
      config.startingModel,
      "--append-system-prompt",
      STAGE_RESULT_PROTOCOL,
      "--",
      prompt,
    ];

    let processResult;
    try {
      processResult = await processRunner(command, args, { cwd: config.workDir, env });
    } catch (error) {
      return errorResult(`pi process could not be started: ${error instanceof Error ? error.message : String(error)}`);
    }

    const lines = processResult.stdout.split("\n");
    const assistantText = lastAssistantText(lines);
    if (assistantText === null) {
      return errorResult(
        `pi produced no completed assistant message (exit code ${processResult.exitCode}). ` +
          `stderr: ${processResult.stderr.slice(0, 500)}`,
      );
    }

    const marker = parseStageResult(assistantText);
    if (marker === null) {
      return errorResult(
        "pi's final message didn't contain a well-formed STAGE_RESULT line — refusing to guess an outcome.",
      );
    }

    const receipt = readReceipt(traceDir);
    const usage = sumUsageFromDecisionsJsonl(readDecisionsJsonl(traceDir));

    let commit: string | undefined;
    if (request.stage === "implement") {
      const afterHead = await gitRunner(["rev-parse", "HEAD"], config.workDir);
      commit = afterHead && afterHead !== beforeHead ? afterHead : undefined;
    }

    return {
      harness: "routed-harness",
      model: receipt ? modelsUsedLabel(receipt.byModel) : "unknown",
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
      costUsd: receipt?.paid ?? 0,
      outcome: marker.outcome,
      failureReason: marker.outcome === "fail" ? marker.reason : undefined,
      commit,
      output: marker.output,
    };
  };
}
