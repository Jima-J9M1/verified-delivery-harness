/**
 * The real, default I/O seams (ProcessRunner, GitRunner) — actual process spawning. Kept in
 * their own file so routedHarnessRunner.ts's orchestration logic never has to touch
 * node:child_process directly, and so tests can import everything else without pulling in a
 * real subprocess dependency at all.
 */

import { spawn } from "node:child_process";
import type { GitRunner, ProcessResult, ProcessRunner } from "./types.js";

export const realProcessRunner: ProcessRunner = (command, args, options) =>
  new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env });
    let stdout = "";
    let stderr = "";
    // Read continuously as data arrives — docs/json.md: "A reader that stops consuming records
    // can stall Pi when the pipe buffer fills."
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({ stdout, stderr, exitCode });
    });
  });

export const realGitRunner: GitRunner = (args, cwd) =>
  new Promise<string | null>((resolve) => {
    const child = spawn("git", args, { cwd });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.on("error", () => resolve(null));
    child.on("close", (exitCode) => {
      resolve(exitCode === 0 ? stdout.trim() : null);
    });
  });
