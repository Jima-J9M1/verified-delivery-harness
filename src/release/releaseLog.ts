/**
 * One append-only JSONL row per `runRelease` completion — the raw data RELEASES.md cites, and
 * what watching (solution/architecture.md section 10) scans for a gate rejection or a budget
 * trip recurring across builds. Same shape/pattern as src/stageLoop/ledger.ts's Ledger, kept
 * separate because a release is a different unit than a stage run (one release can span several
 * stage-loop attempts after a gate rejection retry).
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ReleaseStatus } from "./types.js";

export interface ReleaseLogRow {
  timestamp: string;
  productId: string;
  moldVersion: string;
  status: ReleaseStatus;
  attemptsUsed: number;
  releasedCommit?: string;
  resolverError?: string;
}

export class ReleaseLog {
  constructor(private readonly filePath: string) {}

  append(row: ReleaseLogRow): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(row)}\n`);
  }

  readAll(): ReleaseLogRow[] {
    if (!existsSync(this.filePath)) return [];
    return readFileSync(this.filePath, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as ReleaseLogRow);
  }
}
