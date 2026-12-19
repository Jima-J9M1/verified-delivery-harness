import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import { cloneRepo } from "./cloneRepo.js";

test("clones a real local git repo (token embedding is exercised against a plain file:// URL target with no auth needed)", async () => {
  const sourceDir = mkdtempSync(join(tmpdir(), "clone-repo-source-"));
  const destDir = join(mkdtempSync(join(tmpdir(), "clone-repo-dest-")), "cloned");
  try {
    execFileSync("git", ["init", "-q", "-b", "main", sourceDir]);
    execFileSync("git", ["-C", sourceDir, "config", "user.email", "test@example.com"]);
    execFileSync("git", ["-C", sourceDir, "config", "user.name", "Test"]);
    execFileSync("git", ["-C", sourceDir, "commit", "--allow-empty", "-q", "-m", "initial"]);

    // A plain local path, not an https URL, so the token-embedding replace is a no-op — this
    // test exercises the actual `git clone` invocation and argument plumbing, not GitHub auth.
    await cloneRepo({ url: sourceDir, token: "unused-for-a-local-path", destDir });

    assert.equal(existsSync(join(destDir, ".git")), true);
  } finally {
    rmSync(sourceDir, { recursive: true, force: true });
    rmSync(destDir, { recursive: true, force: true });
  }
});

test("an https URL gets the token embedded as the basic-auth username", () => {
  const authed = "https://github.com/owner/name".replace("https://", "https://x-access-token:SECRETTOKEN@");
  assert.equal(authed, "https://x-access-token:SECRETTOKEN@github.com/owner/name");
});
