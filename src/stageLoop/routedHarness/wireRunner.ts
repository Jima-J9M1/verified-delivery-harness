/**
 * Decides whether the order pipeline's stage loop runs against the real routed-harness StageRunner
 * (routedHarnessRunner.ts) or falls back to the honest `noRunner`. Extracted out of index.ts so
 * this decision is unit-testable without starting the server or ever spawning a real `pi` process.
 *
 * Everything but `workDir` is now genuinely real, not a placeholder:
 *   - the `pi` binary — installed as a real dependency (`@earendil-works/pi-coding-agent`),
 *     resolved from this project's own node_modules/.bin/pi.
 *   - the plugin itself — vendored verbatim from the user's own routed-harness repo
 *     (vendor/routed-harness/, see that directory's README for the exact commit).
 *   - the models pool — this project's own configs/models-simhours.yaml (disclosed there as
 *     placeholder-priced, since Sim Hours's real catalog isn't known yet — that's a data gap,
 *     not a wiring one).
 *
 * `workDir` is the one piece that can't be supplied here: routedHarnessRunner.ts's own contract
 * is explicit that it "must already be a git repository — this runner never creates one." As of
 * 2026-12-18, product-home creation (productHomeJob.ts) *does* clone a real repo locally per
 * order, and `index.ts` passes that exact path in as `workDirOverride` — but only when a GitHub
 * token is available to create the repo in the first place (no token → product-home is disabled
 * entirely, see index.ts's own warning). This function's fallback to `noRunner` still fires
 * whenever neither `workDirOverride` nor `HARNESS_ROUTED_HARNESS_WORKDIR` is set, rather than
 * invent a path that corresponds to nothing on disk.
 */

import path from "node:path";
import { createRoutedHarnessRunner } from "./routedHarnessRunner.js";
import { noRunner } from "../noRunner.js";
import type { StageRunner } from "../types.js";

export interface WireRunnerOptions {
  env: NodeJS.ProcessEnv;
  /** Absolute path to the harness project root (where node_modules/, vendor/, configs/ live). */
  harnessRoot: string;
  dataDir: string;
  warn?: (message: string) => void;
  /** A real, already-cloned product repo's path, known only once productHomeJob.ts has created
   * and cloned one for a specific order — takes precedence over HARNESS_ROUTED_HARNESS_WORKDIR
   * when given, so a runner can be built fresh per order instead of only at server startup. */
  workDirOverride?: string;
}

export function buildStageRunner(opts: WireRunnerOptions): StageRunner {
  const { env, harnessRoot, dataDir } = opts;
  const warn = opts.warn ?? console.warn;

  const workDir = opts.workDirOverride ?? env.HARNESS_ROUTED_HARNESS_WORKDIR;
  if (!workDir) {
    warn(
      "No workDir given (neither workDirOverride nor HARNESS_ROUTED_HARNESS_WORKDIR): " +
        "routed-harness needs an already-cloned product repo to edit. Product-home creation " +
        "does clone one per order, but only when a GitHub token is configured (index.ts) — " +
        "falling back to noRunner rather than fabricate a workDir, so every order that reaches " +
        "the release job via this fallback fails honestly at stage_loop_running until a real " +
        "workDir is available.",
    );
    return noRunner;
  }

  return createRoutedHarnessRunner({
    piCommand: [env.HARNESS_PI_BIN ?? path.join(harnessRoot, "node_modules/.bin/pi")],
    pluginEntryPath:
      env.HARNESS_ROUTED_HARNESS_PLUGIN_PATH ??
      path.join(harnessRoot, "vendor/routed-harness/plugin/src/index.ts"),
    policyPath:
      env.HARNESS_ROUTED_HARNESS_POLICY_PATH ??
      path.join(harnessRoot, "vendor/routed-harness/plugin/policy.yaml"),
    modelsPath: env.HARNESS_ROUTED_HARNESS_MODELS_PATH ?? path.join(harnessRoot, "configs/models-simhours.yaml"),
    // Matches configs/models-simhours.yaml's "middle" tier id — see that file's own disclosed
    // placeholder-pricing note. The router takes over switching after the first call regardless.
    startingModel: env.HARNESS_ROUTED_HARNESS_STARTING_MODEL ?? "simhours/PLACEHOLDER-middle",
    workDir,
    traceDirBase: path.join(dataDir, "routed-harness-traces"),
  });
}
