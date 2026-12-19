import { test } from "node:test";
import assert from "node:assert/strict";

import { routePeopleToCategories } from "./routing.js";
import type { WorldBrief } from "./types.js";

// Role text as the brief states it (solution/world.md) — not hardcoded names in the router
// itself, just used here as the known-correct case to test against.
const haldenTrailBrief: WorldBrief = {
  requestText: "We sell outdoor gear online and get about 400 return and refund requests a week.",
  people: [
    { personId: "rosa", role: "head of customer ops" },
    { personId: "tomas", role: "finance lead" },
    { personId: "ivy", role: "support team lead" },
    { personId: "sam", role: "IT" },
  ],
}

test("routes each Halden Trail category to the right person by role text, not by name", () => {
  const routed = routePeopleToCategories(haldenTrailBrief);
  assert.equal(routed.success?.personId, "rosa");
  assert.equal(routed.money?.personId, "tomas");
  assert.equal(routed.rules?.personId, "ivy");
  assert.equal(routed.systems?.personId, "sam");
});

test("a differently-worded but equivalent role still routes correctly (Friday must not need hardcoded names)", () => {
  const brief: WorldBrief = {
    requestText: "unknown client",
    people: [
      { personId: "p1", role: "VP of Customer Success" },
      { personId: "p2", role: "Billing Manager" },
      { personId: "p3", role: "Returns Policy Owner" },
      { personId: "p4", role: "Platform Engineer" },
    ],
  };
  const routed = routePeopleToCategories(brief);
  assert.equal(routed.success?.personId, "p1");
  assert.equal(routed.money?.personId, "p2");
  assert.equal(routed.rules?.personId, "p3");
  assert.equal(routed.systems?.personId, "p4");
});

test("a category with no matching role routes to nobody, rather than guessing the closest person", () => {
  const brief: WorldBrief = {
    requestText: "unknown client",
    people: [{ personId: "p1", role: "Office Manager" }],
  };
  const routed = routePeopleToCategories(brief);
  assert.equal(routed.success, null);
  assert.equal(routed.money, null);
  assert.equal(routed.rules, null);
  assert.equal(routed.systems, null);
});
