/**
 * Pure: scans the ledger, the release log, and the adapter-call log for the specific failure
 * shapes the brief names (solution/architecture.md section 10) — not generic anomaly detection.
 * No I/O here; fileIssues.ts is what turns a WatchIssue into a real GitHub issue.
 *
 * Deliberately NOT implemented: delivery latency creeping toward the deadline. `deliver`
 * (src/frontDoor.ts) doesn't record its own processing duration anywhere yet, so there is
 * nothing real to scan for that signal — adding a fabricated "always clear" check would be
 * worse than naming the gap, so it's just absent, not stubbed.
 */

import type { AdapterCallLogRow } from "./adapterCallLog.js";
import type { ReleaseLogRow } from "../release/releaseLog.js";
import type { LedgerRow } from "../stageLoop/ledger.js";

export interface WatchIssue {
  /** The dedup key — filing checks for an existing open issue with this signature before
   * creating a new one, so a recurring failure adds evidence to one issue, not forty. */
  signature: string;
  title: string;
  body: string;
  evidenceCount: number;
}

export interface WatchScanInput {
  ledgerRows: LedgerRow[]; // currently unused directly — kept for a future signal that needs
  // stage-run-level detail the release log's own summary rows don't carry.
  releaseRows: ReleaseLogRow[];
  adapterCallRows: AdapterCallLogRow[];
  /** How many repeated failures of the same adapter call (same service+method+error) before
   * it's worth an issue — stands in for "beyond the expected retry count" (test C.3) until a
   * real retrying adapter exists to actually count retries against. Default 3. */
  adapterErrorThreshold?: number;
  /** How many times the same (product, mold version) has to be rejected by the gate across
   * separate release attempts — not the same release's own internal retries, see orchestrate.ts
   * — before it's worth an issue. Default 2 ("recurs across builds"). */
  gateRejectionThreshold?: number;
}

function adapterErrorIssues(rows: AdapterCallLogRow[], threshold: number): WatchIssue[] {
  const groups = new Map<string, AdapterCallLogRow[]>();
  for (const row of rows) {
    if (row.outcomeOk) continue;
    const key = `${row.service}.${row.method}:${row.errorMessage ?? "unknown error"}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const issues: WatchIssue[] = [];
  for (const [key, group] of groups) {
    if (group.length < threshold) continue;
    const first = group[0]!;
    issues.push({
      signature: `adapter-error:${key}`,
      title: `Repeated ${first.service}.${first.method} failures: ${first.errorMessage ?? "unknown error"}`,
      body: [
        `${group.length} failures of \`${first.service}.${first.method}\` with the same error, for product \`${first.productId}\`.`,
        "",
        "Most recent occurrences:",
        ...group.slice(-5).map((r) => `- ${r.timestamp}: ${r.errorMessage ?? "unknown error"} (${r.durationMs}ms)`),
      ].join("\n"),
      evidenceCount: group.length,
    });
  }
  return issues;
}

function gateRejectionIssues(rows: ReleaseLogRow[], threshold: number): WatchIssue[] {
  const groups = new Map<string, ReleaseLogRow[]>();
  for (const row of rows) {
    if (row.status !== "rejected_by_gate") continue;
    const key = `${row.productId}:${row.moldVersion}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const issues: WatchIssue[] = [];
  for (const [key, group] of groups) {
    if (group.length < threshold) continue;
    const [productId, moldVersion] = key.split(":");
    issues.push({
      signature: `gate-rejection:${key}`,
      title: `Gate rejection recurring for ${productId} at ${moldVersion}`,
      body: [
        `${group.length} separate release attempts for \`${productId}\` at mold \`${moldVersion}\` were rejected by the gate.`,
        "This is more likely a sign the mold itself needs a second look than that another autonomous retry would land it (architecture.md section 4).",
        "",
        "Release attempts:",
        ...group.map((r) => `- ${r.timestamp}: ${r.attemptsUsed} attempt(s) used`),
      ].join("\n"),
      evidenceCount: group.length,
    });
  }
  return issues;
}

function budgetTripIssues(rows: ReleaseLogRow[]): WatchIssue[] {
  const groups = new Map<string, ReleaseLogRow[]>();
  for (const row of rows) {
    if (row.status !== "stopped_budget") continue;
    const key = `${row.productId}:${row.moldVersion}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const issues: WatchIssue[] = [];
  for (const [key, group] of groups) {
    // A budget/kill-switch trip is alarming on its own — filed from the first occurrence, unlike
    // the gate-rejection signal above, which the brief frames as needing to recur first.
    const [productId, moldVersion] = key.split(":");
    issues.push({
      signature: `budget-trip:${key}`,
      title: `Budget guiderail stopped a release for ${productId} at ${moldVersion}`,
      body: [
        `${group.length} release attempt(s) for \`${productId}\` at mold \`${moldVersion}\` were stopped by the budget guiderail (architecture.md section 8).`,
        "",
        "Occurrences:",
        ...group.map((r) => `- ${r.timestamp}`),
      ].join("\n"),
      evidenceCount: group.length,
    });
  }
  return issues;
}

export function scanForIssues(input: WatchScanInput): WatchIssue[] {
  const adapterErrorThreshold = input.adapterErrorThreshold ?? 3;
  const gateRejectionThreshold = input.gateRejectionThreshold ?? 2;
  return [
    ...adapterErrorIssues(input.adapterCallRows, adapterErrorThreshold),
    ...gateRejectionIssues(input.releaseRows, gateRejectionThreshold),
    ...budgetTripIssues(input.releaseRows),
  ];
}
