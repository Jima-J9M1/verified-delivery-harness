import type { WorldClient, QuestionCategory } from "./types.js";
import { ConversationLog } from "./conversationLog.js";
import { routePeopleToCategories } from "./routing.js";
import type { Mold } from "../policy/types.js";
import { fieldSpecs } from "./fieldSpecs.js";

// A separate contract for simple deposits. Every money-moving assumption
// requires an explicit answer. Incomplete drafts are kept for diagnosis.
export async function discoverDeposit(client: WorldClient, log: ConversationLog) {
  const people = routePeopleToCategories(await client.getBrief());
  const missing: string[] = [];
  async function ask(category: QuestionCategory, field: string, question:string,
    parse:(text:string)=>number | boolean | undefined) {
    const person = people[category];
    const answer = person ? await client.ask(person.personId, question) : "";
    const value = parse(answer.trim());
    if (value === undefined) missing.push(field);
    log.append({timestamp:new Date().toISOString(),category,moldField:field,question,
      status:value === undefined ? "defaulted" : "answered", personId:person?.personId,
      personRole:person?.role,rawAnswer:answer,value:value ?? null,
      followUpQuestion:value === undefined ? question : undefined});
    return value;
  }
  const days = await ask("rules","policy.returnWindowDays","After what day must we deny late deposit claims?",
    a => Number(a.match(/^(?:deny|reject) late (?:claims|returns) after day (\d{1,3})\.?$/i)?.[1]) || undefined);
  const limit = await ask("money","money.approvalThresholdCents","Above what amount must a deposit refund be approved?",
    a => fieldSpecs.find(s=>s.moldField==="money.approvalThresholdCents")!.parse(a)?.approvalThresholdCents as number | undefined);
  const confirm = (a:string) => /^yes[.!]?$/i.test(a) ? true : undefined;
  await ask("money","money.fullBalance","Return only the unpaid deposit balance without fees, to the original payment method? Answer yes or no.",confirm);
  await ask("systems","systems.booking","Does each ticket identify one booking with its deposit as the only non-shipping payment line, and delivered_on as the start date? Answer yes or no.",confirm);
  if (days && limit) {
    await ask("rules","policy.confirmed","Confirm the inclusive "+days+"-day cutoff, late denial, and approval strictly above "+Number(limit)/100+" dollars. Are these the complete deposit rules? Answer yes or no.",confirm);
  } else missing.push("valid_positive_limits");
  const mold: Mold = {
    version:"deposit-v1",
    money:{approvalThresholdCents:Number(limit ?? 0),labelFeeCents:0,capToNetPaid:true},
    policy:{returnWindowDays:Number(days ?? 0),lateWindowEndDays:Number(days ?? 0),
      lateReturnBonusPct:0,defectCoverageDays:0,incompleteReturnDeductionPct:0,giftCreditOnly:false,
      identificationRequired:true,handToPerson:{repeatReturnCountThreshold:0,repeatReturnWindowDays:0}},
    windowOverrides:[],
  };
  return {mold,missing};
}
