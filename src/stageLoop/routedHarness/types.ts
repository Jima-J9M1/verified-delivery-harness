/**
 * Types for the real routed-harness StageRunner (TRP2 Week 1:
 * https://github.com/Jima-J9M1/routed-harness-, a Pi plugin that picks the model/effort per LLM
 * call). Split out from routedHarnessRunner.ts so the pure translation/parsing logic can be
 * unit-tested with no real `pi` process — only `ProcessRunner`/`GitRunner` are real I/O seams.
 */

export interface RoutedHarnessConfig {
  /** How to invoke the `pi` binary, e.g. ["pi"] or ["npx", "--yes", "@earendil-works/pi-coding-agent"]. */
  piCommand: string[];
  /** Absolute path to routed-harness's plugin/src/index.ts (or a vendored/installed copy of it). */
  pluginEntryPath: string;
  /** Absolute path to a policy.yaml (routed-harness's own, or a mold-specific override). */
  policyPath: string;
  /** Absolute path to a models.yaml-shaped pool — see configs/models-simhours.yaml. */
  modelsPath: string;
  /** A model id present in modelsPath's pool, used to seed the session; the router takes over
   * switching after the first call. */
  startingModel: string;
  /** The product repo Pi edits. Must already be a git repository — this runner never creates
   * one (that's item 3's job). */
  workDir: string;
  /** Where to write each call's ROUTER_TRACE_DIR (decisions.jsonl + receipt.json). One
   * subdirectory per call is created under this. */
  traceDirBase: string;
  /** Extra env vars merged over process.env for the spawned `pi` process — provider keys
   * (SIMHOURS_MODEL_API_KEY etc.) go here, not hardcoded. */
  env?: Record<string, string>;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** The real I/O seam for running `pi`. Default: routedHarnessRunner.ts's real implementation
 * (spawn + stream stdout/stderr continuously, per Pi's own "read stdout continuously" warning).
 * Tests supply a scripted fake instead — no real `pi` process, no provider credentials needed. */
export type ProcessRunner = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => Promise<ProcessResult>;

/** The real I/O seam for the two git calls this runner needs (HEAD before/after Implement). */
export type GitRunner = (args: string[], cwd: string) => Promise<string | null>;

/** routed-harness's own receipt.json shape (plugin/src/commands/receipt.ts's `Receipt`). */
export interface RoutedHarnessReceipt {
  calls: number;
  switches: number;
  effortRaises: number;
  byModel: Record<string, { calls: number; tokens: number; cost: number }>;
  paid: number;
  piReportedCost: number;
  listCost: number;
  cacheHitRate: number;
  configACost: number;
  savingVsA: number;
  rules: Record<string, number>;
  off: boolean;
}

export interface StageResultMarker {
  outcome: "pass" | "fail";
  reason?: string;
  output?: unknown;
}
