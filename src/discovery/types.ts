/**
 * Discovery's types — solution/architecture.md section 2. Deliberately generic: a "category" and
 * a "person's role text," never a hardcoded name like "Rosa" or "Tomás", so the same code routes
 * Friday's unknown client's people too (test D).
 */

import type { MoneyMechanics, PolicyRules, WindowOverride } from "../policy/types.js";

export type QuestionCategory = "success" | "money" | "rules" | "systems";

export interface WorldPerson {
  personId: string;
  role: string;
}

export interface WorldBrief {
  requestText: string;
  people: WorldPerson[];
}

/**
 * The seam between "decide what to ask" (pure, this directory) and "actually ask the world"
 * (real MCP calls against `world.mcp_url` with the factory token) — same reasoning as
 * StageRunner/RepoHost/IssueHost elsewhere in this harness.
 */
export interface WorldClient {
  getBrief(): Promise<WorldBrief>;
  ask(personId: string, question: string): Promise<string>;
}

export interface QuestionPlanItem {
  category: QuestionCategory;
  /** The field this answer is ultimately meant to produce, e.g. "money.approvalThresholdCents". */
  moldField: string;
  question: string;
}

/**
 * One row per question, logged to conversations/ the moment it's resolved — not batched to the
 * end of discovery (architecture.md section 2: "a real audit trail, not a log of questions asked
 * for show").
 */
export interface ConversationLogRow {
  timestamp: string;
  category: QuestionCategory;
  moldField: string;
  question: string;
  status: "answered" | "defaulted";
  /** Who was actually asked, and their role as world_brief described it. Absent only when no
   * one could be routed to this category at all (the brief named nobody with a matching role). */
  personId?: string;
  personRole?: string;
  /** The raw, unparsed answer text — present only when status is "answered". */
  rawAnswer?: string;
  followUpAnswer?: string;
  /** The value that actually went into the mold. Present on both outcomes: the parsed answer,
   * or the default we picked. */
  value: unknown;
  /** Present only when status is "defaulted": the specific question we'd put to the real client
   * to confirm it (test C.11) — never a silent guess. */
  followUpQuestion?: string;
}

/**
 * Business-level facts the policy engine's own Mold (src/policy/types.ts) doesn't need to decide
 * a ticket, but that the rest of the harness does: what "good" looks like (section's "success"
 * column) and the operational facts about the client's systems (its "systems" column). Kept as a
 * separate, additive block rather than folded into policy.Mold, so the engine's input shape never
 * has to change just because discovery learns something engine.ts has no use for.
 */
export interface SuccessMechanics {
  /** e.g. 0.7 for "at least 70% of routine tickets close without a person." Advisory only —
   * nothing in engine.ts reads it; it's what RESULTS.md would compare the actual rate against. */
  routineCloseRateTarget?: number;
  /** Free text: what always goes to a person no matter what the policy math says, beyond R11's
   * own structured conditions — e.g. a category the client names that isn't yet a PolicyRules
   * field. Carried as text, not parsed into code, until it recurs enough to warrant a real field. */
  alwaysEscalateNote?: string;
  /** Free text describing how replies should read — tone, what to name, how to sign off. Nothing
   * in engine.ts reads this yet (it has no reply-formatting step at all); carried as a note for
   * whatever eventually drafts the customer-facing text, same "note until it recurs" reasoning as
   * alwaysEscalateNote above. */
  replyStyleNote?: string;
}

export interface SystemsMechanics {
  testModeOnly: boolean;
  idempotencyKeysRequired: boolean;
  /** Where an approval request is posted, e.g. "#refund-approvals". */
  approvalChannel?: string;
  /** Whether a known service can return a retryable error (Sam's "sometimes 503s, retry"). */
  retryableServiceErrors: boolean;
  /** Whether the approval-resolution event can legitimately arrive more than once. */
  approvalEventCanRepeat: boolean;
}

/**
 * Discovery's full output: the policy engine's own Mold, plus the success/systems blocks
 * architecture.md's table describes. `toEngineMold()` (mold.ts) is what decide() actually reads.
 */
export interface DiscoveredMold {
  version: string;
  createdAt: string;
  money: MoneyMechanics;
  policy: PolicyRules;
  windowOverrides: WindowOverride[];
  success: SuccessMechanics;
  systems: SystemsMechanics;
}
