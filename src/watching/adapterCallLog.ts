/**
 * The one genuinely new store watching needs (solution/architecture.md section 10) — everything
 * else it reads already exists (the ledger, the release log, the idempotency store). Cheap
 * specifically because the guiderails design (section 8) already puts one chokepoint per
 * service family in front of every outgoing call: logging through that chokepoint is a side
 * effect of something that already exists, not a second thing to build.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface AdapterCallLogRow {
  timestamp: string;
  productId: string;
  service: string; // "payments" | "teamChat" | "helpDesk"
  method: string;
  outcomeOk: boolean;
  durationMs: number;
  /** Always 0 today — no retry logic exists yet (test C.3, still open). Carried as a field now
   * so watching's "beyond the expected retry count" check has somewhere real to read once a
   * retrying adapter exists, instead of a second schema change later. */
  retryCount: number;
  errorMessage?: string;
}

export class AdapterCallLog {
  constructor(private readonly filePath: string) {}

  append(row: AdapterCallLogRow): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(row)}\n`);
  }

  readAll(): AdapterCallLogRow[] {
    if (!existsSync(this.filePath)) return [];
    return readFileSync(this.filePath, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as AdapterCallLogRow);
  }
}
