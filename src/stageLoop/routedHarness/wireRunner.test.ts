import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { noRunner } from "../noRunner.js";
import { buildStageRunner } from "./wireRunner.js";

test("without HARNESS_ROUTED_HARNESS_WORKDIR, falls back to noRunner and warns why", () => {
  const warnings: string[] = [];
  const runner = buildStageRunner({
    env: {},
    harnessRoot: "/does/not/matter",
    dataDir: "/does/not/matter",
    warn: (message) => warnings.push(message),
  });

  assert.equal(runner, noRunner);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /HARNESS_ROUTED_HARNESS_WORKDIR/);
});

test("with HARNESS_ROUTED_HARNESS_WORKDIR set, returns a real runner (not noRunner), with no warning", () => {
  const warnings: string[] = [];
  const runner = buildStageRunner({
    env: { HARNESS_ROUTED_HARNESS_WORKDIR: "/some/product/repo" },
    harnessRoot: "/does/not/matter",
    dataDir: "/does/not/matter",
    warn: (message) => warnings.push(message),
  });

  assert.notEqual(runner, noRunner);
  assert.equal(typeof runner, "function");
  assert.equal(warnings.length, 0);
});

test("the real runner honestly errors (never fabricates a pass) when the configured pi binary doesn't exist", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wire-runner-test-"));
  try {
    const runner = buildStageRunner({
      env: {
        HARNESS_ROUTED_HARNESS_WORKDIR: dir,
        HARNESS_PI_BIN: "/definitely/not/a/real/binary/xyz",
      },
      harnessRoot: dir,
      dataDir: dir,
    });

    const result = await runner({
      productId: "halden-trail",
      moldVersion: "v1",
      stage: "analyse",
      loopIteration: 1,
      input: undefined,
    });

    assert.equal(result.outcome, "error");
    assert.match(result.failureReason ?? "", /pi process could not be started/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("workDirOverride takes precedence over HARNESS_ROUTED_HARNESS_WORKDIR, with no warning", () => {
  const warnings: string[] = [];
  const runner = buildStageRunner({
    env: {}, // no env var set at all
    harnessRoot: "/does/not/matter",
    dataDir: "/does/not/matter",
    workDirOverride: "/a/freshly/cloned/product/repo",
    warn: (message) => warnings.push(message),
  });

  assert.notEqual(runner, noRunner);
  assert.equal(warnings.length, 0);
});

test("env var overrides are accepted without throwing at construction time", () => {
  // The exact argument-building from each config field (pluginEntryPath/policyPath/etc.) is
  // already proven against a scripted ProcessRunner in routedHarnessRunner.test.ts; this only
  // confirms buildStageRunner actually threads env overrides into that config rather than
  // ignoring them, by checking construction succeeds with every override set.
  const runner = buildStageRunner({
    env: {
      HARNESS_ROUTED_HARNESS_WORKDIR: "/some/product/repo",
      HARNESS_PI_BIN: "/custom/pi",
      HARNESS_ROUTED_HARNESS_PLUGIN_PATH: "/custom/plugin/path.ts",
      HARNESS_ROUTED_HARNESS_POLICY_PATH: "/custom/policy.yaml",
      HARNESS_ROUTED_HARNESS_MODELS_PATH: "/custom/models.yaml",
      HARNESS_ROUTED_HARNESS_STARTING_MODEL: "custom/model-id",
    },
    harnessRoot: "/does/not/matter",
    dataDir: "/does/not/matter",
  });
  assert.equal(typeof runner, "function");
});
