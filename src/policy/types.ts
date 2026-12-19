/**
 * The policy engine's types. Deliberately generic (field names, not "Halden Trail"-specific
 * logic) so a mold for a different client still fits this shape — per
 * solution/architecture.md section 2 ("the discovery flow has to be a generic question plan...
 * not a hardcoded list of Halden-Trail names"). All money is in cents (integers) to keep every
 * calculation exact until the one rounding step at the end.
 */

export interface MoneyMechanics {
  /** Refund/credit strictly above this needs approval. Exactly at the threshold does not (R10). */
  approvalThresholdCents: number;
  /** Deducted once per return, unless the return is the seller's own error (R5). */
  labelFeeCents: number;
  /** A refund/credit never exceeds what was paid, less anything already refunded (R6). */
  capToNetPaid: boolean;
}

export interface PolicyRules {
  refundCutoffDays?: number;
  /** Unused items in original condition, returned within this many days of delivery: full refund (R1). */
  returnWindowDays: number;
  /** Returned after returnWindowDays but on/before this day: store credit or exchange, not a refund (R2). */
  lateWindowEndDays: number;
  /** A late-return store-credit/exchange bonus, applied after the label fee. 0 unless a change order adds one. */
  lateReturnBonusPct: number;
  /** Defects covered this many days from delivery, worn or not (R3). */
  defectCoverageDays: number;
  /** Deduction applied to an item returned without parts it was sold with (R7). */
  incompleteReturnDeductionPct: number;
  /** A gift recipient gets store credit only, never cash/refund (R8). */
  giftCreditOnly: boolean;
  /** Needs an order number or a matching email; otherwise ask and take no other action (R9). */
  identificationRequired: boolean;
  /** Hand-to-a-person conditions that override any refund math (R11). */
  handToPerson: {
    repeatReturnCountThreshold: number;
    repeatReturnWindowDays: number;
  };
}

/**
 * An optional date-bounded override of returnWindowDays, e.g. the Halden Trail change order's
 * 45-day window for deliveries in a holiday range. Generic on purpose: a different mold's
 * change order would set different bounds, not different code.
 */
export interface WindowOverride {
  deliveredFromDate: string; // inclusive, ISO date (virtual time)
  deliveredToDate: string; // inclusive, ISO date (virtual time)
  returnWindowDays: number;
}

export interface Mold {
  version: string;
  money: MoneyMechanics;
  policy: PolicyRules;
  windowOverrides: WindowOverride[];
}

export interface ReturnRequestFacts {
  deliveryDate: string; // ISO date, virtual time
  ticketDate: string; // ISO date, virtual time
  itemPricePaidCents: number; // what the customer paid for the returned item(s); includes tax
  shippingFeePaidCents: number; // original shipping fee paid on the order, if any
  alreadyRefundedCents: number; // toward R6's cap

  isFinalSale: boolean;
  isDefective: boolean;
  defectiveReplacementAvailable: boolean;
  replacementDeclinedOrOutOfStock: boolean;
  isSellerError: boolean; // wrong item / damaged on arrival / defective (R5)
  isIncompleteReturn: boolean;
  isGift: boolean;
  hasIdentification: boolean;

  isInjurySafetyIssue: boolean;
  isLegalThreat: boolean;
  hasOpenPaymentDispute: boolean;
  customerReturnCountInWindow: number;

  /** Present only for a kit return (R12); absent for an ordinary single-item return. */
  kit?: {
    kitPricePaidCents: number;
    returnedPartListPriceCents: number;
    kitTotalListPriceCents: number;
  };
}

export type DecisionActionType =
  | "refund"
  | "store_credit"
  | "exchange_or_credit_offer"
  | "replacement_offer"
  | "decline"
  | "ask_for_identification"
  | "hand_to_person";

export interface Decision {
  action: DecisionActionType;
  amountCents?: number;
  /**
   * Disclosed judgment call: for a "refund" this means the money is about to move and approval
   * must happen first (matches the E2 journey exactly). For an "exchange_or_credit_offer", no
   * money has moved yet — the customer hasn't chosen — so `needsApproval` here is computed for
   * convenience against the eventual amount, not a live gate. The actual gate, either way, is
   * the payments adapter's independent check at execution time (solution/architecture.md
   * section 8), not this flag — this flag only decides whether *this engine* should route the
   * delivery to `deferred`-and-request-approval instead of acting immediately.
   */
  needsApproval: boolean;
  approvalThresholdCents?: number;
  /** Which policy rules this decision rests on — every decision must cite at least one. */
  ruleRefs: string[];
  /** A short, plain explanation, in the client's reply style, naming the clause (ties to Ivy's answer). */
  explanation: string;
}

/**
 * The shared contract between the builder and the examiner (src/checks/gate.ts), and — since
 * deployment (architecture.md section 6) — between a deployed version and whichever traffic the
 * live pointer routes to it (src/traffic/versionRegistry.ts). Defined here, not in gate.ts,
 * because ticketing/process.ts needs it too and shouldn't depend on the checks module to get it.
 */
/**
 * Decision | Promise<Decision>, not just Decision: a hand-written engine (haldenTrailDecide) is
 * synchronous, but a real AI-built product (processCandidateResolver.ts) runs as its own process
 * reached over HTTP, which is necessarily async. Both shapes satisfy every caller because every
 * real call site already awaits its result (ticketing/process.ts, traffic/healthCheck.ts) — an
 * `await` on a non-Promise value is a no-op, so this widening breaks nothing synchronous.
 */
export type Decide = (mold: Mold, facts: ReturnRequestFacts) => Decision | Promise<Decision>;
