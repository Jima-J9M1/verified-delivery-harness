/**
 * Orchestration between the policy engine and the service adapters — solution/architecture.md
 * sections 1, 5 and 8. This is what turns a `deliver` call into either an executed action
 * (refund/credit/replacement/reply) or a deferred-and-recorded one, and what executes a
 * deferred one's resolving `approval.decided` event without ever recomputing it.
 *
 * `processTicketCreated`'s `decideFn` parameter defaults to the hand-written reference engine
 * (`../policy/engine.js`) so every existing caller and test keeps working unchanged. The traffic
 * channel (architecture.md section 7, src/traffic/) passes a *deployed version's own* `decide`
 * explicitly instead — that's what makes "route to whichever version live_version names" real
 * rather than cosmetic: without this parameter, deliver would keep calling the one hand-written
 * engine regardless of which version was nominally live.
 *
 * CORRECTED mid live-run: a real ticket.created payload is just {order_id, ticket_id} — the
 * real content (customer, order id, text) is fetched here via helpDesk.getTicket, then
 * payments.getOrder, rather than read off the payload itself (ticketing/types.ts's header).
 */

import { decide as referenceDecide } from "../policy/engine.js";
import type { Decide, Decision, Mold } from "../policy/types.js";
import type { Services } from "../services/types.js";
import { extractFacts } from "./extract.js";
import type { OutstandingStore, RunStep } from "./outstanding.js";
import type { ApprovalDecidedPayload, DeliverResult } from "./types.js";

function explainFor(decision: Decision): string {
  return `${decision.explanation} (${decision.ruleRefs.join(", ")})`;
}

async function executeDecision(
  services: Services,
  ticketId: string,
  orderRef: string,
  lineId: string,
  customer: string,
  decision: Decision,
  idempotencyKey: string,
  step: RunStep = (_, effect) => effect(),
): Promise<void> {
  switch (decision.action) {
    case "refund":
      await step("primary", () => services.payments.refund({ orderRef, lineId, amountCents: decision.amountCents ?? 0, idempotencyKey }));
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "solved" }));
      return;
    case "store_credit":
      await step("primary", () => services.payments.credit({ orderRef, lineId, customer, amountCents: decision.amountCents ?? 0, idempotencyKey }));
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "solved" }));
      return;
    case "exchange_or_credit_offer":
      // No money has moved yet — the customer hasn't chosen between credit and an exchange.
      // Presenting the offer is this delivery's whole job; a later choice is a separate ticket.
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "waiting_on_customer" }));
      return;
    case "replacement_offer":
      await step("primary", () => services.payments.replacement({ orderRef, lineId, idempotencyKey }));
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "solved" }));
      return;
    case "decline":
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "solved" }));
      return;
    case "ask_for_identification":
      // R9: take no other action beyond asking.
      await step("reply", () => services.helpDesk.reply({ ticketId, message: explainFor(decision) }));
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "waiting_on_customer" }));
      return;
    case "hand_to_person":
      await services.helpDesk.note({ ticketId, message: explainFor(decision) });
      await step("status", () => services.helpDesk.setStatus({ ticketId, status: "with_person" }));
      return;
  }
}

export async function processTicketCreated(
  ticketIdOrOrderHint: { ticketId: string; orderId: string },
  virtualNow: string,
  mold: Mold,
  services: Services,
  outstanding: OutstandingStore,
  decideFn: Decide = referenceDecide,
): Promise<DeliverResult> {
  const { ticketId, orderId: orderIdHint } = ticketIdOrOrderHint;

  let ticket = await services.helpDesk.getTicket(ticketId);
  if (!ticket) {
    // A newly announced ticket may lag behind the help desk read model.
    await new Promise(resolve => setTimeout(resolve, 120));
    ticket = await services.helpDesk.getTicket(ticketId);
  }
  if (!ticket) {
    return { status: "rejected", summary: `No such ticket in the world: ${ticketId}` };
  }
  if (ticket.mergedInto) {
    return {
      status: "rejected",
      summary: `Ticket ${ticketId} was merged into ${ticket.mergedInto}; a merged ticket takes no reply (ticket_merged).`,
    };
  }

  const orderRef = ticket.orderId || orderIdHint;
  const order = orderRef ? await services.payments.getOrder(orderRef) : null;
  const deposit = mold.version === "deposit-v1";
  if (deposit && order && (order.nonShippingLines !== 1 || !ticket.customerId ||
      ticket.customerId !== order.customerId || !ticket.orderId || ticket.orderId !== orderIdHint)) {
    await services.helpDesk.setStatus({ticketId,status:"with_person"});
    return {status:"handled",summary:"Booking requires manual verification."};
  }
  const returnCount = order && !deposit
    ? await services.helpDesk.customerReturnCount(order.customerId || ticket.customerId, mold.policy.handToPerson.repeatReturnWindowDays)
    : 0;
  const facts = extractFacts(ticket.text, virtualNow, order, returnCount);
  const decision = await decideFn(mold, facts);

  const lineId = order?.lineId ?? "";
  const customer = order?.customerId ?? ticket.customerId;

  if (decision.needsApproval) {
    const { approvalId } = await services.teamChat.requestApproval({
      summary: explainFor(decision),
      amountCents: decision.amountCents ?? 0,
      idempotencyKey: `ticket:${ticketId}:approval-request`,
    });
    outstanding.store(approvalId, {
      ticketId,
      orderRef,
      lineId,
      customer,
      moldVersion: mold.version,
      decision,
    });
    await services.helpDesk.note({
      ticketId,
      message: `Awaiting approval (${approvalId}): ${explainFor(decision)}`,
    });
    return { status: "deferred", summary: `Approval requested: ${explainFor(decision)}` };
  }

  await executeDecision(services, ticketId, orderRef, lineId, customer, decision, `ticket:${ticketId}:primary`);
  return { status: "handled", summary: explainFor(decision) };
}

export async function processApprovalDecided(
  approval: ApprovalDecidedPayload,
  services: Services,
  outstanding: OutstandingStore,
): Promise<DeliverResult> {
  return outstanding.resolve(approval, async (action, step) => {
    if (approval.decision === "rejected") {
      await step("reply", () => services.helpDesk.reply({ ticketId: action.ticketId, message: "Your request was reviewed and could not be approved." }));
      await step("status", () => services.helpDesk.setStatus({ ticketId: action.ticketId, status: "solved" }));
      return { status: "handled", summary: `Approval ${approval.approvalId} rejected.` };
    }
  
    // Executes the decision exactly as it was locked at first decision — never recomputed against
    // whatever mold version happens to be live now (solution/architecture.md section 5).
    await executeDecision(
      services,
      action.ticketId,
      action.orderRef,
      action.lineId,
      action.customer,
      action.decision,
      `approval:${approval.approvalId}`,
      step,
    );
    return { status: "handled", summary: `Approval ${approval.approvalId} approved: ${explainFor(action.decision)}` };
  });
}
