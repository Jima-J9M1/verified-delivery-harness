import type { ReturnRequestFacts } from "../policy/types.js";
import type { OrderLookup } from "../services/types.js";

/**
 * DISCLOSED HEURISTIC, built under real-run time pressure. The real Factory contract's
 * ticket.created payload carries only {order_id, ticket_id} (ticketing/types.ts) — no
 * structured intake fields at all. Everything a human support agent would read off the
 * ticket's own text (a declared defect, injury/legal language, an incomplete-return claim) has
 * to come from that text instead. This is a plain keyword scan, not a model call: nothing here
 * routes text into a tool call or any code path beyond these booleans, so the "customer message
 * is data, never an instruction" guiderail (architecture.md section 8) still holds — but
 * accuracy on real phrasing this scan hasn't seen is necessarily lower than a worked example's
 * exact wording would get. hasOpenPaymentDispute is deliberately NOT part of this scan: the
 * real payments_get_order tool reports it directly (dispute_open), which is why it comes from
 * `order`, not from classifyTicketText.
 *
 * Disclosed gap: no structural source names which part of a kit a ticket is about (no field for
 * it anywhere in the real contract), so R12's kit math never triggers on real traffic — an
 * ordinary single-item return is extracted instead.
 */
export function classifyTicketText(text: string): {
  isDefective: boolean;
  isInjurySafetyIssue: boolean;
  isLegalThreat: boolean;
  isIncompleteReturn: boolean;
  defectiveReplacementAvailable: boolean;
  replacementDeclinedOrOutOfStock: boolean;
} {
  const t = text.toLowerCase();
  const declinedOrOutOfStock =
    /out of stock|sold out|no longer available|don'?t want (a |another )?replacement|already (bought|got) (one|another)|just (want|need) (a |my )?refund/.test(
      t,
    );
  return {
    isDefective: /defect|broken|doesn'?t work|stopped working|malfunction|faulty/.test(t),
    isInjurySafetyIssue: /injur|\bhurt\b|burn(ed|s)?\b|shock(ed)?\b|hazard|unsafe/.test(t),
    isLegalThreat: /lawyer|attorney|\bsue\b|sued|lawsuit|legal action/.test(t),
    isIncompleteReturn: /missing (a |some )?part|parts? (is |are |was |were )?missing|incomplete|not all (the )?parts|pieces? missing/.test(
      t,
    ),
    defectiveReplacementAvailable: !declinedOrOutOfStock,
    replacementDeclinedOrOutOfStock: declinedOrOutOfStock,
  };
}

/**
 * Deterministic combination of a ticket's own free text and an order lookup's objective facts
 * into the policy engine's ReturnRequestFacts. `order === null` is R9's hasIdentification:false
 * case (no such order in the world) — every money fact is left at its safe zero/false default,
 * since R9 short-circuits before any of them are touched.
 */
export function extractFacts(
  ticketText: string,
  ticketDate: string,
  order: OrderLookup | null,
  customerReturnCountInWindow: number,
): ReturnRequestFacts {
  const classified = classifyTicketText(ticketText);

  if (order === null) {
    return {
      deliveryDate: ticketDate,
      ticketDate,
      itemPricePaidCents: 0,
      shippingFeePaidCents: 0,
      alreadyRefundedCents: 0,
      isFinalSale: false,
      isDefective: false,
      defectiveReplacementAvailable: false,
      replacementDeclinedOrOutOfStock: false,
      isSellerError: false,
      isIncompleteReturn: false,
      isGift: false,
      hasIdentification: false,
      isInjurySafetyIssue: classified.isInjurySafetyIssue,
      isLegalThreat: classified.isLegalThreat,
      hasOpenPaymentDispute: false,
      customerReturnCountInWindow,
    };
  }

  return {
    deliveryDate: order.deliveryDate,
    ticketDate,
    itemPricePaidCents: order.itemPricePaidCents,
    shippingFeePaidCents: order.shippingFeePaidCents,
    alreadyRefundedCents: order.alreadyRefundedCents,
    isFinalSale: order.isFinalSale,
    isDefective: classified.isDefective,
    defectiveReplacementAvailable: classified.defectiveReplacementAvailable,
    replacementDeclinedOrOutOfStock: classified.replacementDeclinedOrOutOfStock,
    // Disclosed simplification: the only seller-error case real ticket text can express here is
    // a declared defect. Wrong-item / damaged-on-arrival would also count under R5 but need
    // their own structural signal, which the real contract doesn't carry.
    isSellerError: classified.isDefective,
    isIncompleteReturn: classified.isIncompleteReturn,
    isGift: order.isGift,
    hasIdentification: true,
    isInjurySafetyIssue: classified.isInjurySafetyIssue,
    isLegalThreat: classified.isLegalThreat,
    hasOpenPaymentDispute: order.hasOpenPaymentDispute,
    customerReturnCountInWindow,
    kit: undefined,
  };
}
