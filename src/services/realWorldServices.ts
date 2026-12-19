/**
 * Real Services adapters against the world MCP server's actual tools (factoryWorldCalls.ts),
 * replacing the disclosed-fake in-memory stand-ins (fakeServices.ts) for a deployed version that
 * must act on Sim Hours' own simulated world rather than a local map.
 *
 * CORRECTED mid live-run, from a fresh `tools/list` call against the real server
 * (factoryWorldCalls.ts's header has the full story): `payments_get_order` really does return
 * item-level facts (final_sale, list_price, kit part prices, refunded/credited/remaining per
 * line) — the previous version of this file's disclosed "only money totals" note was wrong,
 * based on a tool (`payments_get`) that never existed. `getOrder` below reads the real line
 * data directly; the "primary source is the ticket, this is only a fallback" design this file
 * used to describe is gone too, since the real ticket payload carries no order facts at all
 * (ticketing/types.ts).
 *
 * Disclosed simplification: a real order can have several lines; this adapter treats the first
 * non-SHIP line as "the" item a ticket is about (no structural field says which line a ticket
 * names). SHIP is always the shipping-fee line.
 */

import type { HelpDeskAdapter, OrderLookup, PaymentsAdapter, Services, TeamChatAdapter, TicketLookup } from "./types.js";
import {
  type WorldCredentials,
  helpdeskCustomerReturns,
  helpdeskGetTicket,
  helpdeskNote,
  helpdeskReply,
  helpdeskSetStatus,
  paymentsCredit,
  paymentsGetOrder,
  paymentsRefund,
  paymentsReplacement,
  teamchatPost,
  teamchatRequestApproval,
} from "../discovery/factoryWorldCalls.js";

export class RealPaymentsAdapter implements PaymentsAdapter {
  constructor(private readonly creds: WorldCredentials) {}

  async getOrder(orderId: string): Promise<OrderLookup | null> {
    const order = await paymentsGetOrder(this.creds, orderId);
    if (order === null) return null;
    const mainLine = order.lines.find((l) => l.lineId !== "SHIP") ?? null;
    const shipLine = order.lines.find((l) => l.lineId === "SHIP") ?? null;
    return {
      nonShippingLines: order.lines.filter(l => l.lineId !== "SHIP").length,
      orderId: order.orderId,
      customerId: order.customer,
      customerEmail: order.email,
      deliveryDate: order.deliveredOn ?? "",
      itemPricePaidCents: mainLine?.paidCents ?? 0,
      shippingFeePaidCents: shipLine?.paidCents ?? 0,
      alreadyRefundedCents: (mainLine?.refundedCents ?? 0) + (mainLine?.creditedCents ?? 0),
      isFinalSale: mainLine?.isFinalSale ?? false,
      isGift: order.isGift,
      hasOpenPaymentDispute: order.hasOpenPaymentDispute,
      lineId: mainLine?.lineId ?? "SHIP",
      kit: mainLine?.kitListPricesCents
        ? { kitPricePaidCents: mainLine.paidCents, listPrices: mainLine.kitListPricesCents }
        : undefined,
    };
  }

  async refund(args: { orderRef: string; lineId: string; amountCents: number; idempotencyKey: string }): Promise<void> {
    await paymentsRefund(this.creds, args.orderRef, args.lineId, args.amountCents, "Return approved", args.idempotencyKey);
  }

  async credit(args: {
    orderRef: string;
    lineId: string;
    customer: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<void> {
    await paymentsCredit(this.creds, args.orderRef, args.lineId, args.customer, args.amountCents, "Return approved", args.idempotencyKey);
  }

  async replacement(args: { orderRef: string; lineId: string; idempotencyKey: string }): Promise<void> {
    await paymentsReplacement(this.creds, args.orderRef, args.lineId, args.idempotencyKey);
  }
}

export class RealTeamChatAdapter implements TeamChatAdapter {
  constructor(
    private readonly creds: WorldCredentials,
    private readonly approvalChannel: string,
  ) {}

  async requestApproval(args: {
    summary: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<{ approvalId: string }> {
    return teamchatRequestApproval(this.creds, this.approvalChannel, args.summary, args.amountCents, args.summary, args.idempotencyKey);
  }
}

export class RealHelpDeskAdapter implements HelpDeskAdapter {
  constructor(
    private readonly creds: WorldCredentials,
    private readonly internalChannel: string,
  ) {}

  async getTicket(ticketId: string): Promise<TicketLookup | null> {
    const ticket = await helpdeskGetTicket(this.creds, ticketId);
    if (ticket === null) return null;
    return {
      ticketId: ticket.ticketId,
      customerId: ticket.customer,
      orderId: ticket.orderId,
      text: ticket.text,
      status: ticket.status,
      mergedInto: ticket.mergedInto,
    };
  }

  async customerReturnCount(customerId: string, days: number): Promise<number> {
    if (!customerId) return 0;
    return helpdeskCustomerReturns(this.creds, customerId, days);
  }

  async reply(args: { ticketId: string; message: string }): Promise<void> {
    await helpdeskReply(this.creds, args.ticketId, args.message, `reply:${args.ticketId}:${hash(args.message)}`);
  }

  async note(args: { ticketId: string; message: string }): Promise<void> {
    await helpdeskNote(this.creds, args.ticketId, args.message, `note:${args.ticketId}:${hash(args.message)}`);
  }

  async setStatus(args: { ticketId: string; status: "open" | "waiting_on_customer" | "with_person" | "solved" }): Promise<void> {
    await helpdeskSetStatus(this.creds, args.ticketId, args.status, `status:${args.ticketId}:${args.status}`);
  }
}

function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

export function buildRealWorldServices(creds: WorldCredentials, approvalChannel = "refund-approvals", internalChannel = "internal"): Services {
  return {
    payments: new RealPaymentsAdapter(creds),
    teamChat: new RealTeamChatAdapter(creds, approvalChannel),
    helpDesk: new RealHelpDeskAdapter(creds, internalChannel),
  };
}
