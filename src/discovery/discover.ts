/**
 * Turns `world_brief` + `world_ask` answers into a versioned DiscoveredMold, logging every
 * question to conversations/ the moment it's resolved (architecture.md section 2). Driven
 * entirely through WorldClient, so it's fully testable against a scripted fake — no live
 * world.mcp_url needed to prove the routing/parsing/logging logic is correct.
 */

import { fieldSpecs } from "./fieldSpecs.js";
import { routePeopleToCategories } from "./routing.js";
import type { ConversationLog } from "./conversationLog.js";
import type { DiscoveredMold, WorldClient, WorldPerson } from "./types.js";

export async function runDiscovery(opts: {
  worldClient: WorldClient;
  conversationLog: ConversationLog;
  moldVersion: string;
}): Promise<DiscoveredMold> {
  const { worldClient, conversationLog, moldVersion } = opts;
  const brief = await worldClient.getBrief();
  const routed = routePeopleToCategories(brief);

  const money: Record<string, unknown> = {};
  // No fieldSpec asks about this: a late-return bonus only exists once a change order adds one
  // (architecture.md section 2's "versioning, not patching" — haldenTrailV1 has none either).
  // Discovery's v1 mold always starts at 0; a change order's own mold-diff step sets it on v2.
  const policy: Record<string, unknown> = { lateReturnBonusPct: 0 };
  const success: Record<string, unknown> = {};
  const systems: Record<string, unknown> = {};
  const blockFor: Record<string, Record<string, unknown>> = { money, policy, success, systems };

  for (const spec of fieldSpecs) {
    const person: WorldPerson | null = routed[spec.category];
    const block = blockFor[spec.moldField.split(".")[0]!]!;
    const timestamp = new Date().toISOString();

    if (!person) {
      // Nobody matched this category's role keywords — the question is never asked, same as an
      // unanswered one: a marked default, never a silent guess.
      Object.assign(block, spec.defaultValue);
      conversationLog.append({
        timestamp,
        category: spec.category,
        moldField: spec.moldField,
        question: spec.question,
        status: "defaulted",
        value: spec.defaultValue,
        followUpQuestion: spec.followUpQuestion,
      });
      continue;
    }

    const rawAnswer = await worldClient.ask(person.personId, spec.question);
    let parsed = spec.parse(rawAnswer);
    let followUpAnswer: string | undefined;
    if (!parsed && (spec.category === "money" || spec.category === "rules")) {
      followUpAnswer = await worldClient.ask(person.personId, spec.followUpQuestion);
      parsed = spec.parse(followUpAnswer);
    }

    if (parsed === null) {
      Object.assign(block, spec.defaultValue);
      conversationLog.append({
        timestamp,
        category: spec.category,
        moldField: spec.moldField,
        question: spec.question,
        status: "defaulted",
        personId: person.personId,
        personRole: person.role,
        rawAnswer, followUpAnswer,
        value: spec.defaultValue,
        followUpQuestion: spec.followUpQuestion,
      });
      continue;
    }

    Object.assign(block, parsed);
    conversationLog.append({
      timestamp,
      category: spec.category,
      moldField: spec.moldField,
      question: spec.question,
      status: "answered",
      personId: person.personId,
      personRole: person.role,
      rawAnswer, followUpAnswer,
      followUpQuestion: followUpAnswer !== undefined ? spec.followUpQuestion : undefined,
      value: parsed,
    });
  }

  return {
    version: moldVersion,
    createdAt: new Date().toISOString(),
    money: money as unknown as DiscoveredMold["money"],
    policy: policy as unknown as DiscoveredMold["policy"],
    windowOverrides: [],
    success: success as unknown as DiscoveredMold["success"],
    systems: systems as unknown as DiscoveredMold["systems"],
  };
}
