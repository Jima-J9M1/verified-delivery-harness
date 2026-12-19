/**
 * Adapter interfaces standing in for Sim Hours' own tools (payments_*, teamchat_*, helpdesk_*).
 * Generic shape, not Halden-Trail-specific — a different mold's client would implement the same
 * interfaces against its own systems. solution/architecture.md section 8 treats one adapter per
 * service family as the guiderail chokepoint: this is that seam.
 */

export interface OrderLookup {
  nonShippingLines?: number;
  orderId: string;
  customerId: string;
  customerEmail: string;
  deliveryDate: string; // ISO date, virtual time
  itemPricePaidCents: number;
  shippingFeePaidCents: number;
  alreadyRefundedCents: number;
  isFinalSale: boolean;
  isGift: boolean;
  hasOpenPaymentDispute: boolean;
  /** Which order line a decision's refund/credit/replacement acts on — real payments_* tools
   * (payments_refund/credit/replacement) require this, not just an order id. */
  lineId: string;
  /** Present only for a kit order. listPrices keys are part ids, matching a ticket's returnedPartId. */
  kit?: {
    kitPricePaidCents: number;
    listPrices: Record<string, number>;
  };
}

export interface PaymentsAdapter {
  getOrder(orderNumberOrEmail: string): Promise<OrderLookup | null>;
  refund(args: { orderRef: string; lineId: string; amountCents: number; idempotencyKey: string }): Promise<void>;
  credit(args: {
    orderRef: string;
    lineId: string;
    customer: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<void>;
  replacement(args: { orderRef: string; lineId: string; idempotencyKey: string }): Promise<void>;
}

export interface TeamChatAdapter {
  requestApproval(args: {
    summary: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<{ approvalId: string }>;
}

export type HelpDeskStatus = "open" | "waiting_on_customer" | "with_person" | "solved";

export interface TicketLookup {
  ticketId: string;
  customerId: string;
  orderId: string;
  text: string;
  status: string;
  mergedInto: string | null;
}

export interface HelpDeskAdapter {
  getTicket(ticketId: string): Promise<TicketLookup | null>;
  /** How many returns this customer made in the last `days` days — R11's repeat-return count,
   * from the help desk's own records (real helpdesk_customer_returns), not a ticket field. */
  customerReturnCount(customerId: string, days: number): Promise<number>;
  reply(args: { ticketId: string; message: string }): Promise<void>;
  note(args: { ticketId: string; message: string }): Promise<void>;
  setStatus(args: { ticketId: string; status: HelpDeskStatus }): Promise<void>;
}

export interface Services {
  payments: PaymentsAdapter;
  teamChat: TeamChatAdapter;
  helpDesk: HelpDeskAdapter;
}
