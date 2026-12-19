import { test } from "node:test";
import assert from "node:assert/strict";

import { scanForIssues } from "./watch.js";
import type { AdapterCallLogRow } from "./adapterCallLog.js";
import type { ReleaseLogRow } from "../release/releaseLog.js";

function adapterRow(overrides: Partial<AdapterCallLogRow> = {}): AdapterCallLogRow {
  return {
    timestamp: "2026-12-15T00:00:00.000Z",
    productId: "halden-trail",
    service: "helpDesk",
    method: "reply",
    outcomeOk: false,
    durationMs: 10,
    retryCount: 0,
    errorMessage: "503 Service Unavailable",
    ...overrides,
  };
}

function releaseRow(overrides: Partial<ReleaseLogRow> = {}): ReleaseLogRow {
  return {
    timestamp: "2026-12-15T00:00:00.000Z",
    productId: "halden-trail",
    moldVersion: "v1",
    status: "rejected_by_gate",
    attemptsUsed: 1,
    ...overrides,
  };
}

test("adapter errors below the threshold file nothing", () => {
  const issues = scanForIssues({
    ledgerRows: [],
    releaseRows: [],
    adapterCallRows: [adapterRow(), adapterRow()],
  });
  assert.equal(issues.length, 0);
});

test("adapter errors at or above the threshold file one deduped issue, keyed by service+method+error", () => {
  const rows = [adapterRow(), adapterRow(), adapterRow()];
  const issues = scanForIssues({ ledgerRows: [], releaseRows: [], adapterCallRows: rows });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.signature, "adapter-error:helpDesk.reply:503 Service Unavailable");
  assert.equal(issues[0]?.evidenceCount, 3);
});

test("a different error message on the same service+method is a separate signature", () => {
  const rows = [
    adapterRow(),
    adapterRow(),
    adapterRow(),
    adapterRow({ errorMessage: "timeout" }),
    adapterRow({ errorMessage: "timeout" }),
    adapterRow({ errorMessage: "timeout" }),
  ];
  const issues = scanForIssues({ ledgerRows: [], releaseRows: [], adapterCallRows: rows });
  assert.equal(issues.length, 2);
  const signatures = issues.map((i) => i.signature).sort();
  assert.deepEqual(signatures, [
    "adapter-error:helpDesk.reply:503 Service Unavailable",
    "adapter-error:helpDesk.reply:timeout",
  ]);
});

test("a successful call never counts toward the adapter-error threshold", () => {
  const rows = [adapterRow({ outcomeOk: true }), adapterRow({ outcomeOk: true }), adapterRow({ outcomeOk: true })];
  const issues = scanForIssues({ ledgerRows: [], releaseRows: [], adapterCallRows: rows });
  assert.equal(issues.length, 0);
});

test("a single gate rejection — one release attempt — does not file; it must recur across builds", () => {
  const issues = scanForIssues({
    ledgerRows: [],
    releaseRows: [releaseRow({ attemptsUsed: 3 })],
    adapterCallRows: [],
  });
  assert.equal(issues.length, 0);
});

test("the same product+mold rejected by the gate across two separate release attempts files one issue", () => {
  const rows = [releaseRow({ timestamp: "2026-12-14T00:00:00.000Z" }), releaseRow({ timestamp: "2026-12-15T00:00:00.000Z" })];
  const issues = scanForIssues({ ledgerRows: [], releaseRows: rows, adapterCallRows: [] });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.signature, "gate-rejection:halden-trail:v1");
  assert.equal(issues[0]?.evidenceCount, 2);
});

test("a released row never counts as a gate rejection", () => {
  const rows = [releaseRow({ status: "released" }), releaseRow({ status: "released" })];
  const issues = scanForIssues({ ledgerRows: [], releaseRows: rows, adapterCallRows: [] });
  assert.equal(issues.length, 0);
});

test("a budget trip files from the first occurrence — no recurrence needed", () => {
  const issues = scanForIssues({
    ledgerRows: [],
    releaseRows: [releaseRow({ status: "stopped_budget" })],
    adapterCallRows: [],
  });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.signature, "budget-trip:halden-trail:v1");
  assert.equal(issues[0]?.evidenceCount, 1);
});

test("custom thresholds are honored", () => {
  const rows = [adapterRow(), adapterRow()];
  const issues = scanForIssues({
    ledgerRows: [],
    releaseRows: [],
    adapterCallRows: rows,
    adapterErrorThreshold: 2,
  });
  assert.equal(issues.length, 1);
});

test("an empty scan files nothing", () => {
  const issues = scanForIssues({ ledgerRows: [], releaseRows: [], adapterCallRows: [] });
  assert.deepEqual(issues, []);
});
