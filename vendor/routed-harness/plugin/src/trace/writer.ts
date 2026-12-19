// One JSON line per event. Decision lines are what reviewers (and the interview) read.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class TraceWriter {
  readonly file: string;
  private base: Record<string, unknown>;
  constructor(dir: string, base: Record<string, unknown> = {}) {
    this.base = base;
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "decisions.jsonl");
  }
  write(ev: string, data: Record<string, unknown>) {
    try { appendFileSync(this.file, JSON.stringify({ ts: new Date().toISOString(), ev, ...this.base, ...data }) + "\n"); }
    catch { /* tracing must never break the agent */ }
  }
}
