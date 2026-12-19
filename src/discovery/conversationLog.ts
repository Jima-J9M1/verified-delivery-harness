/**
 * One append-only JSONL row per question, written the moment it's resolved — not batched to the
 * end of discovery (architecture.md section 2). Same shape/pattern as Ledger/ReleaseLog/
 * AdapterCallLog elsewhere in this harness. This is what makes conversations/ (required by the
 * code submission) a real audit trail: every mold field traces to exactly one row here.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ConversationLogRow } from "./types.js";

export class ConversationLog {
  constructor(private readonly filePath: string) {}

  append(row: ConversationLogRow): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(row)}\n`);
  }

  readAll(): ConversationLogRow[] {
    if (!existsSync(this.filePath)) return [];
    return readFileSync(this.filePath, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as ConversationLogRow);
  }
}
