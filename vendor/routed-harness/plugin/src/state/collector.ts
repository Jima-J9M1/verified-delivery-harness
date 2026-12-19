// Turns Pi's raw events into the router's State. Pure logic: no Pi import, so it is tested without Pi.
import type { Effort, Signals, State } from "../types.ts";

export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }

const TEST_CMD = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|pnpm test|jest|vitest|go test|cargo test|mvn test|gradle test)\b/;
const FAILED_COUNT = /(\d+)\s+(failed|failing|failures?|errors?)\b/i;
const EXIT_FAIL = /exit(ed)? (with )?(code|status) [1-9]/i;

/** Pi's thinking levels mapped to the router's three effort levels, and back. */
export const toEffort = (level: string | undefined): Effort =>
  level === "high" || level === "xhigh" || level === "max" ? "high" : level === "medium" ? "medium" : "low";

/** Pull file paths out of free text (the ticket). Paths only RAISE floors, so reading them from text is safe. */
export const pathsInText = (text: string): string[] =>
  [...new Set(text.match(/[\w.-]+(\/[\w.-]+)+/g) ?? [])];

export class Collector {
  ticket = "";
  systemTokens = 0;
  paths = new Set<string>();
  calls = 0;
  callsSinceSwitch = 0;
  lastUsage: Usage | null = null;
  lastCallAt = 0;
  compacted = false;
  failuresSinceEffortRaise: number | null = null;
  signals: Signals = { failedTests: 0, failedCommands: 0, repeatedEdits: 0, cleanCalls: 0 };
  private edits = new Map<string, number>();
  private turnFailedCommands = 0;
  private turnFailedTests: number | null = null; // null = no test run this turn
  private turnTestsPassed = false;

  setTicket(text: string) {
    this.ticket = text;
    for (const p of pathsInText(text)) this.paths.add(p);
  }

  /** One assistant reply finished (message_end). */
  onAssistant(u: Usage, now: number) {
    this.lastUsage = u; this.lastCallAt = now; this.calls++; this.callsSinceSwitch++;
  }

  /** One tool finished (tool_execution_end). */
  onTool(name: string, args: any, isError: boolean, resultText: string) {
    const path = args?.path ?? args?.file_path ?? args?.filePath;
    if (typeof path === "string") this.paths.add(path.replace(/^\.\//, ""));
    if (name === "edit" || name === "write") {
      if (typeof path === "string") this.edits.set(path, (this.edits.get(path) ?? 0) + 1);
      return;
    }
    if (name !== "bash") return;
    const cmd = String(args?.command ?? "");
    const failed = isError || EXIT_FAIL.test(resultText);
    if (TEST_CMD.test(cmd)) {
      const m = resultText.match(FAILED_COUNT);
      const n = m ? Number(m[1]) : failed ? 1 : 0;
      if (n > 0) this.turnFailedTests = Math.max(this.turnFailedTests ?? 0, n);
      else this.turnTestsPassed = true;
    } else if (failed) this.turnFailedCommands++;
  }

  /** The turn ended (turn_end): fold this turn's results into the signals. */
  onTurnEnd() {
    const g = this.signals;
    const troubled = this.turnFailedCommands > 0 || (this.turnFailedTests ?? 0) > 0;
    if (this.turnTestsPassed && !this.turnFailedTests) { g.failedTests = 0; this.edits.clear(); }
    if (this.turnFailedTests !== null) g.failedTests = this.turnFailedTests;
    if (troubled) {
      g.failedCommands += this.turnFailedCommands;
      g.cleanCalls = 0;
      if (this.failuresSinceEffortRaise !== null) this.failuresSinceEffortRaise++;
    } else {
      g.failedCommands = 0;
      g.cleanCalls++;
    }
    g.repeatedEdits = Math.max(0, ...this.edits.values());
    this.turnFailedCommands = 0; this.turnFailedTests = null; this.turnTestsPassed = false;
  }

  onCompact() { this.compacted = true; }

  /** After a model switch: the trouble that caused it is "handled"; start counting again. */
  onSwitch() {
    this.callsSinceSwitch = 0; this.failuresSinceEffortRaise = null;
    this.signals = { failedTests: 0, failedCommands: 0, repeatedEdits: 0, cleanCalls: 0 };
    this.edits.clear();
  }

  onEffortRaise() { this.failuresSinceEffortRaise = 0; }

  /** Build the router's State. newToolChars = size of this turn's tool results (about 4 chars per token). */
  toState(model: string, effort: Effort, now: number, newToolChars: number, expectedCalls: number): State {
    const u = this.lastUsage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    return {
      model, effort,
      prefixTokens: u.input + u.cacheRead + u.cacheWrite,
      newTokens: u.output + Math.ceil(newToolChars / 4),
      secondsSinceLastCall: this.lastCallAt ? (now - this.lastCallAt) / 1000 : 0,
      compacted: this.compacted,
      systemTokens: this.systemTokens,
      warmAfterCompaction: this.systemTokens,
      paths: [...this.paths],
      ticket: this.ticket,
      signals: { ...this.signals },
      callsSinceSwitch: this.callsSinceSwitch,
      failuresSinceEffortRaise: this.failuresSinceEffortRaise,
      expectedRemainingCalls: Math.max(1, expectedCalls - this.calls),
    };
  }

  /** Called after each decision: a compaction only counts once. */
  afterDecision() { this.compacted = false; }
}
