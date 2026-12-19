/**
 * The question plan's content (solution/architecture.md section 2's table), as data: one spec
 * per mold field (or small group of fields answered together), each knowing its own category, its
 * question, how to parse a raw answer, and — when parsing fails or nobody could be asked — a safe
 * default plus the specific follow-up question a real client would need to confirm (test C.11:
 * never a silent guess).
 *
 * Every default leans toward the more defensive behavior deliberately: capToNetPaid=true,
 * approvalThresholdCents=0 (everything waits for a person until confirmed otherwise),
 * identificationRequired=true, testModeOnly/idempotencyKeysRequired/retryableServiceErrors/
 * approvalEventCanRepeat=true. A wrong "too cautious" default costs a slower shift; a wrong
 * "too permissive" one risks exactly what Rosa's own complaint was about (a bot that refunds
 * things the policy says not to) — so every default picks the side that fails safe.
 *
 * Parsing a live person's free-text answer is inherently best-effort: Sim Hours' actual phrasing
 * is unknown until a real run happens (the brief's own quoted answers are a human-readable
 * summary, not a verbatim transcript of every possible Q&A). That's exactly why a failed parse
 * falls back to a disclosed default with a named follow-up question instead of guessing — the
 * fallback is the safety net this file exists to provide, not a sign something's broken.
 */

import type { QuestionCategory } from "./types.js";

export interface FieldSpec {
  category: QuestionCategory;
  /** Dotted label for conversations/ — may cover more than one key, e.g. "policy.handToPerson". */
  moldField: string;
  question: string;
  /** Returns the parsed key(s) to merge into that block, or null if the answer didn't parse. */
  parse: (answer: string) => Record<string, unknown> | null;
  defaultValue: Record<string, unknown>;
  followUpQuestion: string;
}

function dollarsToCents(text: string): number | null {
  const amounts = [...text.matchAll(/(?:\$\s*([\d,.]+)|([\d,.]+)\s*dollars?\b)/gi)];
  if (amounts.length !== 1 || /-\s*\$/.test(text)) return null;
  const value = (amounts[0]![1] ?? amounts[0]![2]!).replace(/[.,]$/, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function percentToFraction(text: string): number | null {
  const m = text.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) / 100 : null;
}

function daysFrom(text: string): number | null {
  const yearMatch = text.match(/(\d+(?:\.\d+)?)\s*year/i);
  if (yearMatch) return Math.round(Number(yearMatch[1]) * 365);
  const dayMatch = text.match(/(\d+)\s*day/i);
  if (dayMatch) return Number(dayMatch[1]);
  return null;
}

const NO_WORDS = /\bno\b|\bnever\b|\bnot\b|\bcannot\b|\bcan't\b|\bnone\b|\bnothing\b/i;
const YES_WORDS = /\byes\b|\bcan\b|\bshould\b|\bdoes\b/i;

export const fieldSpecs: FieldSpec[] = [
  // --- Success ---
  {
    category: "success",
    moldField: "success.routineCloseRateTarget",
    question: "What fraction of routine tickets should close without a person touching them?",
    parse: (a) => {
      const frac = percentToFraction(a);
      return frac === null ? null : { routineCloseRateTarget: frac };
    },
    defaultValue: { routineCloseRateTarget: undefined },
    followUpQuestion: "What fraction (or percentage) of routine tickets should close without a person?",
  },
  {
    category: "success",
    moldField: "success.alwaysEscalateNote",
    question: "Beyond the policy itself, what always goes to a human no matter what the math says?",
    parse: (a) => (a.trim().length > 0 ? { alwaysEscalateNote: a.trim() } : null),
    defaultValue: { alwaysEscalateNote: undefined },
    followUpQuestion: "Is there anything, beyond the policy's own rules, that should always go to a person?",
  },

  // --- Money ---
  {
    category: "money",
    moldField: "money.approvalThresholdCents",
    question: "Above what amount does a refund or credit need a person's approval first?",
    parse: (a) => {
      if (!/\b(approv\w*|sign.off|authori[sz]\w*)\b/i.test(a) || /\bfee\b/i.test(a)) return null;
      const cents = dollarsToCents(a);
      return cents === null ? null : { approvalThresholdCents: cents };
    },
    defaultValue: { approvalThresholdCents: 0 },
    followUpQuestion: "Above what dollar amount does a refund need approval before it goes out?",
  },
  {
    category: "money",
    moldField: "money.labelFeeCents",
    question: "Is any fee deducted from a return, and how much?",
    parse: (a) => {
      if (!/\b(fee|fees|deducted|deduction)\b/i.test(a) || /\bapprov\w*/i.test(a)) return null;
      if (/\bno fee\b|\bnot deducted\b|\bfree\b/i.test(a)) return /\$|dollars/i.test(a) ? null : { labelFeeCents: 0 };
      const cents = dollarsToCents(a);
      return cents === null ? null : { labelFeeCents: cents };
    },
    defaultValue: { labelFeeCents: 0 },
    followUpQuestion: "Is a label or handling fee deducted from a return, and if so, how much?",
  },
  {
    category: "money",
    moldField: "money.capToNetPaid",
    question: "Can a refund or credit ever exceed what the customer actually paid?",
    parse: (a) => {
      if (NO_WORDS.test(a)) return { capToNetPaid: true };
      if (YES_WORDS.test(a)) return { capToNetPaid: false };
      return null;
    },
    defaultValue: { capToNetPaid: true },
    followUpQuestion: "Confirm: a refund or credit should never exceed what was actually paid. Correct?",
  },

  // --- Rules ---
  {
    category: "rules",
    moldField: "policy.returnWindowDays",
    question: "Within how many days of delivery does an unused item get a full refund?",
    parse: (a) => {
      const cutoff = a.match(/\b(?:deny|reject)\s+late\s+(?:claims|returns)\s+after\s+day\s+(\d+)\b/i);
      const days = cutoff ? Number(cutoff[1]) : daysFrom(a);
      return days === null ? null : { returnWindowDays: days };
    },
    defaultValue: { returnWindowDays: 30 },
    followUpQuestion: "Within how many days of delivery does an unused return qualify for a full refund?",
  },
  {
    category: "rules",
    moldField: "policy.lateWindowEndDays",
    question: "After that window, until what day does a late return still get store credit or an exchange?",
    parse: (a) => {
      const days = daysFrom(a);
      return days === null ? null : { lateWindowEndDays: days };
    },
    defaultValue: { lateWindowEndDays: 60 },
    followUpQuestion: "Until what day after delivery does a late return still get store credit or an exchange (instead of nothing)?",
  },
  {
    category: "rules",
    moldField: "policy.defectCoverageDays",
    question: "How long from delivery are defects covered, regardless of wear?",
    parse: (a) => {
      const days = daysFrom(a);
      return days === null ? null : { defectCoverageDays: days };
    },
    defaultValue: { defectCoverageDays: 365 },
    followUpQuestion: "How many days from delivery are defects covered, worn or not?",
  },
  {
    category: "rules",
    moldField: "policy.incompleteReturnDeductionPct",
    question: "What deduction applies when a returned item is missing parts it was sold with?",
    parse: (a) => {
      if (/\bno deduction\b|\bnothing\b|\bfull\b/i.test(a)) return { incompleteReturnDeductionPct: 0 };
      const pct = percentToFraction(a);
      return pct === null ? null : { incompleteReturnDeductionPct: pct };
    },
    defaultValue: { incompleteReturnDeductionPct: 0 },
    followUpQuestion: "What percentage is deducted when a returned item is missing parts it was sold with?",
  },
  {
    category: "rules",
    moldField: "policy.giftCreditOnly",
    question: "When a gift is returned, does the recipient get a refund, or store credit only?",
    parse: (a) => {
      if (/store credit|credit only/i.test(a)) return { giftCreditOnly: true };
      if (/\brefund\b/i.test(a) && !/credit/i.test(a)) return { giftCreditOnly: false };
      return null;
    },
    defaultValue: { giftCreditOnly: true },
    followUpQuestion: "When a gift is returned, should the recipient get store credit only, or a cash refund?",
  },
  {
    category: "rules",
    moldField: "policy.identificationRequired",
    question: "If a return can't be matched to an order number or a matching email, what should happen?",
    parse: (a) => {
      if (/not required|don't need|optional/i.test(a)) return { identificationRequired: false };
      if (/order number|matching email|ask for|identification/i.test(a)) return { identificationRequired: true };
      return null;
    },
    defaultValue: { identificationRequired: true },
    followUpQuestion: "Confirm: before any refund decision, is an order number or a matching email required?",
  },
  {
    category: "rules",
    moldField: "policy.handToPerson",
    question: "How many returns by the same customer, within how many days, should always go to a person regardless of the policy math?",
    parse: (a) => {
      // Looks for numbers next to "returns" and "days" specifically, not just the first two
      // numbers anywhere in the text — a rule reference like "Rule R11" elsewhere in the same
      // answer would otherwise be misread as the window.
      const countMatch = a.match(/(\d+)\s*(?:or more\s*)?returns?/i);
      const windowMatch = a.match(/(\d+)\s*days?/i);
      if (!countMatch || !windowMatch) return null;
      return {
        handToPerson: {
          repeatReturnCountThreshold: Math.round(Number(countMatch[1])),
          repeatReturnWindowDays: Math.round(Number(windowMatch[1])),
        },
      };
    },
    defaultValue: { handToPerson: { repeatReturnCountThreshold: 3, repeatReturnWindowDays: 90 } },
    followUpQuestion: "How many returns by one customer, within how many days, should always be handed to a person?",
  },
  {
    category: "rules",
    moldField: "success.replyStyleNote",
    question: "How should replies to customers read — tone, and how should they be signed?",
    parse: (a) => (a.trim().length > 0 ? { replyStyleNote: a.trim() } : null),
    defaultValue: { replyStyleNote: undefined },
    followUpQuestion: "How should a customer-facing reply be written and signed?",
  },

  // --- Systems ---
  {
    category: "systems",
    moldField: "systems.testModeOnly",
    question: "Is this build running in test mode only, and are idempotency keys required on every money-moving call?",
    parse: (a) => {
      const testMode = /test mode/i.test(a) ? true : /live mode|production/i.test(a) ? false : null;
      const idempotency = /idempotency/i.test(a) ? true : null;
      if (testMode === null && idempotency === null) return null;
      const result: Record<string, unknown> = {};
      if (testMode !== null) result.testModeOnly = testMode;
      if (idempotency !== null) result.idempotencyKeysRequired = idempotency;
      return result;
    },
    defaultValue: { testModeOnly: true, idempotencyKeysRequired: true },
    followUpQuestion: "Confirm: is this build test mode only, and should every money-moving call carry an idempotency key?",
  },
  {
    category: "systems",
    moldField: "systems.retryableServiceErrors",
    question: "If a service call fails with a transient error (like a 503), should it be retried?",
    parse: (a) => {
      if (/do not retry|no retry|never retry/i.test(a)) return { retryableServiceErrors: false };
      if (/retry/i.test(a)) return { retryableServiceErrors: true };
      return null;
    },
    defaultValue: { retryableServiceErrors: true },
    followUpQuestion: "Should a transient service failure (e.g. a 503) be retried once before giving up?",
  },
  {
    category: "systems",
    moldField: "systems.approvalEventCanRepeat",
    question: "Can the event reporting a person's approval decision ever arrive more than once?",
    parse: (a) => {
      if (/only once|never repeats|exactly once/i.test(a)) return { approvalEventCanRepeat: false };
      if (/twice|more than once|duplicate|repeat/i.test(a)) return { approvalEventCanRepeat: true };
      return null;
    },
    defaultValue: { approvalEventCanRepeat: true },
    followUpQuestion: "Can an approval-decision event legitimately arrive more than once for the same request?",
  },
  {
    category: "systems",
    moldField: "systems.approvalChannel",
    question: "Where should a request for approval be posted?",
    parse: (a) => {
      const m = a.match(/#[\w-]+/);
      return m ? { approvalChannel: m[0] } : null;
    },
    defaultValue: { approvalChannel: undefined },
    followUpQuestion: "Which channel should an approval request be posted to?",
  },
];

export function fieldSpecsForCategory(category: QuestionCategory): FieldSpec[] {
  return fieldSpecs.filter((spec) => spec.category === category);
}
