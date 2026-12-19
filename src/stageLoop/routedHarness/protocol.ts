/**
 * Pure logic for talking to Pi over its documented JSON event stream (`pi --mode json`,
 * see node_modules/@earendil-works/pi-coding-agent/docs/json.md) — no process spawning, no
 * file I/O, so this is unit-testable against fixture strings alone.
 *
 * Pi is a general coding agent: it doesn't know what "pass" means for our Analyse/Plan/
 * Implement/Evaluate stages. STAGE_RESULT_PROTOCOL is the contract this runner requires every
 * call to honor — one final line naming outcome/reason/output, explicitly. If a run doesn't
 * produce that line, parseStageResult returns null and the caller treats it as outcome "error",
 * never as a silently assumed "pass" (same discipline as noRunner.ts).
 */

import type { StageName, StageRunRequest } from "../types.js";

export const STAGE_RESULT_PROTOCOL = [
  "When you have finished this task, output exactly one line of the exact form:",
  'STAGE_RESULT: {"outcome":"pass"|"fail","reason":"<one sentence>","output":<json value>}',
  "as the very last line of your final message, with nothing after it.",
  '- outcome "fail" means you could not complete the task; "reason" must say why, concretely',
  "  (e.g. a failing test's name and its actual output), never a vague guess.",
  '- "output" is whatever the next stage needs from you (for implement: omit it, the commit is',
  "  read from git directly, not from this field).",
  "- Do not claim \"pass\" without having actually run the check that proves it — a cited test",
  "  command and its real output, not an assertion that it \"should\" work.",
].join("\n");

const STAGE_INSTRUCTIONS: Record<StageName, string> = {
  analyse:
    "Analyse: read the mold (the policy rules and facts shape given below) and produce a short, " +
    "ordered breakdown of the implementation work — not code yet.",
  plan:
    "Plan: given the previous stage's output (and, on a retry, failure feedback), produce a " +
    "concrete implementation plan: which files change, in what order, and how you'll verify it.",
  implement:
    "Implement: write the code per the plan, in this repository, and commit it with git. Do not " +
    "report the commit SHA yourself — it's read from git directly after you finish. " +
    "Your product must run as its own real, standalone service (see processCandidateResolver.ts " +
    "for why: a real client needs to be able to keep running it after this week ends, not " +
    "depend on living inside this harness's own process) — the gate and the traffic channel " +
    "will start it and talk to it, nothing more, so it must follow this exact contract: " +
    'a package.json with a "start" script (`npm start`) that starts an HTTP server listening ' +
    "on the port given in the $PORT environment variable; GET /health must answer 200 once " +
    "ready to serve; POST /decide must accept a JSON body of the exact shape " +
    '{"mold": <Mold>, "facts": <ReturnRequestFacts>} (as given to you below) and answer with a ' +
    "JSON body that is a Decision (the same three shapes this mold/facts input already uses) — " +
    "not a wrapper, not extra fields, exactly a Decision.",
  evaluate:
    "Evaluate: run this repository's real test command and report the actual result. Cite the " +
    "command and its real output in \"reason\" — never assert a result you didn't observe.",
  review:
    "Review: you did not write this code (treat it as someone else's pull request, even if an " +
    "earlier call to you happened to implement it) and your job is to be skeptical, not to " +
    "confirm it works — that already happened in Evaluate. The input below gives you a commit " +
    "SHA; run `git show <that commit>` (and `git log -p` for more context if needed) to see " +
    "exactly what it changed, and look specifically for what a narrow behavioral test battery " +
    "would miss: security " +
    "issues (secrets, injection, unsafe input handling), a requirement from the mold that the " +
    "diff ignores or half-implements, error handling that silently swallows a failure, and code " +
    "that will mislead whoever reads it next. Fail on a real, specific issue found in the actual " +
    "diff — never on style preference, and never \"pass\" just because the code looks plausible " +
    "or because you want to be agreeable.",
};

/** Builds the user-turn task prompt for one stage. Pure — the only I/O-shaped input is the
 * request object itself, which is already fully resolved data, not a live call. */
export function buildStagePrompt(request: StageRunRequest): string {
  return [
    `Product: ${request.productId}  Mold version: ${request.moldVersion}  Loop iteration: ${request.loopIteration}`,
    STAGE_INSTRUCTIONS[request.stage],
    "",
    "Input for this stage (JSON):",
    JSON.stringify(request.input ?? null, null, 2),
  ].join("\n");
}

const STAGE_RESULT_LINE = /^STAGE_RESULT:\s*(\{[\s\S]*\})\s*$/m;

/** Finds and parses the STAGE_RESULT line in an assistant message's final text. Returns null —
 * never a guessed outcome — when the line is missing or its JSON doesn't parse, or `outcome`
 * isn't exactly "pass" or "fail". */
export function parseStageResult(assistantText: string): { outcome: "pass" | "fail"; reason?: string; output?: unknown } | null {
  const match = STAGE_RESULT_LINE.exec(assistantText);
  if (!match) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.outcome !== "pass" && obj.outcome !== "fail") return null;
  return {
    outcome: obj.outcome,
    reason: typeof obj.reason === "string" ? obj.reason : undefined,
    output: "output" in obj ? obj.output : undefined,
  };
}

interface JsonMessageEvent {
  type: string;
  message?: { role?: string; content?: unknown };
}

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => (block && typeof block === "object" && "text" in block ? String((block as { text: unknown }).text ?? "") : ""))
      .join("\n");
  }
  return "";
}

/** Scans Pi's JSONL event stream (one JSON object per line) for the *last* completed assistant
 * message and returns its text. Per docs/json.md: message_end carries the authoritative final
 * content, message_update is delta-only and must not be used for the final text. */
export function lastAssistantText(jsonlLines: string[]): string | null {
  let last: string | null = null;
  for (const line of jsonlLines) {
    if (line.trim().length === 0) continue;
    let event: JsonMessageEvent;
    try {
      event = JSON.parse(line) as JsonMessageEvent;
    } catch {
      continue; // a malformed line (shouldn't happen per the documented framing) is skipped, not fatal
    }
    if (event.type === "message_end" && event.message?.role === "assistant") {
      last = textOfContent(event.message.content);
    }
  }
  return last;
}

interface DecisionUsageLine {
  ev: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** Sums token usage from routed-harness's own decisions.jsonl "usage" lines (written on every
 * assistant message, independent of any routing decision) — more precise than Pi's own
 * message_update usage, since the plugin already separates input/output/cache per call. */
export function sumUsageFromDecisionsJsonl(jsonlLines: string[]): { tokensIn: number; tokensOut: number } {
  let tokensIn = 0;
  let tokensOut = 0;
  for (const line of jsonlLines) {
    if (line.trim().length === 0) continue;
    let event: DecisionUsageLine;
    try {
      event = JSON.parse(line) as DecisionUsageLine;
    } catch {
      continue;
    }
    if (event.ev !== "usage") continue;
    tokensIn += (event.input ?? 0) + (event.cacheRead ?? 0);
    tokensOut += event.output ?? 0;
  }
  return { tokensIn, tokensOut };
}

/** "the model(s) this call actually used", from receipt.json's byModel keys — joined with "+"
 * when routing switched mid-call, since the ledger's `model` field is a single string. */
export function modelsUsedLabel(byModel: Record<string, unknown>): string {
  const ids = Object.keys(byModel);
  return ids.length > 0 ? ids.join("+") : "unknown";
}
