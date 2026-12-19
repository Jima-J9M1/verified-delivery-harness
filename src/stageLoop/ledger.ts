/**
 * The append-only ledger: one row per stage run, including failed iterations, per
 * solution/architecture.md section 3. This is what RESULTS.md reconciles against later, and
 * what the code submission's ledger/ directory literally is — so the schema here isn't a
 * convenience format, it's the thing a cost or outcome claim has to cite.
 *
 * One JSONL file per product (ledger/{product}.jsonl): newline-delimited so a row is written
 * with a single append, never a read-modify-write of the whole file — a stage run that crashes
 * mid-loop still leaves every row written before it intact.
 */

import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { StageName, StageRunResult } from "./types.js";

export interface LedgerRow {
  runId: string;
  product: string;
  moldVersion: string;
  stage: StageName | "gate" | "interview";
  loopIteration: number;
  harness: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  costReported?: boolean;
  startedAt: string;
  endedAt: string;
  outcome: StageRunResult["outcome"];
  commit?: string;
}

export class Ledger {
  constructor(private readonly filePath: string) {}

  append(row: LedgerRow): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(row)}\n`);
  }

  readAll(): LedgerRow[] {
    if (!existsSync(this.filePath)) return [];
    const raw = readFileSync(this.filePath, "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as LedgerRow);
  }

  totalCostUsd(): number {
    return this.readAll().reduce((sum, row) => sum + row.costUsd, 0);
  }
}
