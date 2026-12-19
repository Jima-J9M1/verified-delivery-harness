/**
 * What a `deliver` payload carries for the two kinds this build handles.
 *
 * CORRECTED mid live-run: the real Factory contract's ticket.created payload is NOT a rich
 * structured-intake shape — confirmed live (HARNESS_DEBUG_LOG_TICKET_PAYLOAD) against the real
 * halden-trail run, every ticket this build has seen sends exactly `{order_id, ticket_id}` and
 * nothing else. The previous version of this file invented a rich shape (declaredIssue,
 * orderFacts, customerReturnCountInWindow, ...) that the real contract never sends; every real
 * ticket this run processed before this fix was rejected as "malformed" as a result. The real
 * content (customer, order id, channel, text, status) is fetched via the real
 * `helpdesk_get_ticket` tool (HelpDeskAdapter.getTicket) once this pointer arrives — see
 * extract.ts's header for how the ticket's free text is turned into decision-relevant facts.
 */

export interface TicketCreatedPayload {
  orderId: string;
  ticketId: string;
}

export interface ApprovalDecidedPayload {
  approvalId: string;
  decision: "approved" | "rejected";
  eventId: string;
}

export interface DeliverRequest {
  requestId: string;
  kind: string;
  virtualNow: string; // ISO date, used as ticketDate for extraction
  payload: unknown;
}

export interface DeliverResult {
  status: "handled" | "deferred" | "rejected";
  summary: string;
}
