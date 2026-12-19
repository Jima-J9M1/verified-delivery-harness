import { test } from "node:test";
import assert from "node:assert/strict";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { buildInitialLayout } from "./layout.js";

const input = {
  productId: "halden-trail",
  clientName: "Halden Trail",
  mold: haldenTrailV1,
  createdAt: "2026-12-14T00:00:00Z",
};

test("buildInitialLayout includes README, AGENTS.md, the mold at its own version, and the three product dirs", () => {
  const files = buildInitialLayout(input);
  const paths = files.map((f) => f.path).sort();
  assert.deepEqual(paths, [
    "AGENTS.md",
    "README.md",
    "conversations/.gitkeep",
    "deliveries/.gitkeep",
    "ledger/.gitkeep",
    `mold/${haldenTrailV1.version}.json`,
  ]);
});

test("AGENTS.md states the runtime contract ($PORT, /health, /decide) and points at the mold file, without restating the mold's own rules", () => {
  const files = buildInitialLayout(input);
  const agentsMd = files.find((f) => f.path === "AGENTS.md")!.content;
  assert.ok(agentsMd.includes("$PORT"));
  assert.ok(agentsMd.includes("GET /health"));
  assert.ok(agentsMd.includes("POST /decide"));
  assert.ok(agentsMd.includes(`mold/${haldenTrailV1.version}.json`));
  // Short on purpose (OpenAI's own "give a map, not a 1,000-page manual" lesson): a table of
  // contents pointing at the mold file, not a restatement of its rules — an absolute cap, since
  // a short mold could otherwise be shorter than any reasonable map that points at it.
  assert.ok(agentsMd.length < 1500, `AGENTS.md is ${agentsMd.length} chars — too long to be "a map, not a manual"`);
  assert.ok(!agentsMd.includes("R1"), "AGENTS.md must point at the mold's rules, never restate them");
});

test("buildInitialLayout never includes checks/ — that stays in the examiner's separate repo", () => {
  const files = buildInitialLayout(input);
  assert.ok(files.every((f) => !f.path.startsWith("checks/")));
});

test("buildInitialLayout writes the exact mold object, parseable back to the same value", () => {
  const files = buildInitialLayout(input);
  const moldFile = files.find((f) => f.path === `mold/${haldenTrailV1.version}.json`);
  assert.ok(moldFile);
  assert.deepEqual(JSON.parse(moldFile!.content), haldenTrailV1);
});

test("buildInitialLayout's README names the product id, client name and mold version", () => {
  const files = buildInitialLayout(input);
  const readme = files.find((f) => f.path === "README.md")!.content;
  assert.ok(readme.includes("halden-trail"));
  assert.ok(readme.includes("Halden Trail"));
  assert.ok(readme.includes(haldenTrailV1.version));
});
