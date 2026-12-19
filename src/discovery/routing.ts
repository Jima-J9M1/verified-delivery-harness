/**
 * Routes each question category to whoever `world_brief` says can answer it — by keyword-matching
 * the person's role text, never a hardcoded name. This is what "world_brief tells us who to ask;
 * we don't assume the roles are named the same way twice" (architecture.md section 2) actually
 * means in code: Halden Trail's "head of customer ops" and Friday's differently-worded equivalent
 * both have to route to "success" from the same keyword list, or this doesn't generalize at all.
 *
 * Deliberately conservative: a role with no matching keyword routes to nobody for that category,
 * rather than guessing the closest person — an unroutable category becomes a defaulted mold field
 * with its own follow-up question (fieldSpecs.ts), never a question asked of the wrong person.
 */

import type { QuestionCategory, WorldBrief, WorldPerson } from "./types.js";

const CATEGORY_KEYWORDS: Record<QuestionCategory, RegExp> = {
  success: /customer (ops|operations|service)|success|escalat/i,
  money: /financ|approv|billing|payments?/i,
  rules: /support|policy|returns?/i,
  systems: /\bIT\b|engineer|systems?|technical|platform/i,
};

export function routePeopleToCategories(brief: WorldBrief): Record<QuestionCategory, WorldPerson | null> {
  const result = {} as Record<QuestionCategory, WorldPerson | null>;
  for (const category of Object.keys(CATEGORY_KEYWORDS) as QuestionCategory[]) {
    const pattern = CATEGORY_KEYWORDS[category];
    result[category] = brief.people.find((person) => pattern.test(person.role)) ?? null;
  }
  return result;
}
