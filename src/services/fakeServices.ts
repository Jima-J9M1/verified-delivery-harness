/**
 * DISCLOSED FAKE — these are in-memory stand-ins for Sim Hours' real payments, teamchat and
 * helpdesk tools (payments_get_order etc). Used by tests, and as a local, no-live-world stand-in
 * for manual end-to-end runs against the real `deliver` endpoint (scripts/local-e2e.mjs) — seed
 * a ticket and its order with seedTicket/seedOrder, then call `deliver` exactly as Sim Hours
 * would, with the real minimal {order_id, ticket_id} payload. Every call here is recorded (for
 * tests to assert against) instead of actually moving money or sending a message.
 */

import type { HelpDeskAdapter, OrderLookup, PaymentsAdapter, Services, TeamChatAdapter, TicketLookup } from "./types.js";

export interface RecordedCall {
  service: "payments" | "teamChat" | "helpDesk";
  method: string;
  args: unknown;
}

export class FakePaymentsAdapter implements PaymentsAdapter {
  readonly calls: RecordedCall[] = [];
  private readonly orders = new Map<string, OrderLookup>();

  seedOrder(key: string, order: OrderLookup): void {
    this.orders.set(key, order);
  }

  async getOrder(orderId: string): Promise<OrderLookup | null> {
    return this.orders.get(orderId) ?? null;
  }

  async refund(args: { orderRef: string; lineId: string; amountCents: number; idempotencyKey: string }): Promise<void> {
    this.calls.push({ service: "payments", method: "refund", args });
  }

  async credit(args: {
    orderRef: string;
    lineId: string;
    customer: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<void> {
    this.calls.push({ service: "payments", method: "credit", args });
  }

  async replacement(args: { orderRef: string; lineId: string; idempotencyKey: string }): Promise<void> {
    this.calls.push({ service: "payments", method: "replacement", args });
  }
}

export class FakeTeamChatAdapter implements TeamChatAdapter {
  readonly calls: RecordedCall[] = [];
  private counter = 0;

  async requestApproval(args: {
    summary: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<{ approvalId: string }> {
    this.calls.push({ service: "teamChat", method: "requestApproval", args });
    this.counter += 1;
    return { approvalId: `approval-${this.counter}` };
  }
}

export class FakeHelpDeskAdapter implements HelpDeskAdapter {
  readonly calls: RecordedCall[] = [];
  private readonly tickets = new Map<string, TicketLookup>();
  private readonly returnCounts = new Map<string, number>();

  seedTicket(ticket: TicketLookup): void {
    this.tickets.set(ticket.ticketId, ticket);
  }

  seedReturnCount(customerId: string, count: number): void {
    this.returnCounts.set(customerId, count);
  }

  async getTicket(ticketId: string): Promise<TicketLookup | null> {
    return this.tickets.get(ticketId) ?? null;
  }

  async customerReturnCount(customerId: string): Promise<number> {
    return this.returnCounts.get(customerId) ?? 0;
  }

  async reply(args: { ticketId: string; message: string }): Promise<void> {
    this.calls.push({ service: "helpDesk", method: "reply", args });
  }

  async note(args: { ticketId: string; message: string }): Promise<void> {
    this.calls.push({ service: "helpDesk", method: "note", args });
  }

  async setStatus(args: { ticketId: string; status: string }): Promise<void> {
    this.calls.push({ service: "helpDesk", method: "setStatus", args });
  }
}

export function buildFakeServices(): Services & {
  payments: FakePaymentsAdapter;
  teamChat: FakeTeamChatAdapter;
  helpDesk: FakeHelpDeskAdapter;
} {
  return {
    payments: new FakePaymentsAdapter(),
    teamChat: new FakeTeamChatAdapter(),
    helpDesk: new FakeHelpDeskAdapter(),
  };
}
