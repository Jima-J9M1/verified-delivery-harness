import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTicketText, extractFacts } from "./extract.js";
import type { OrderLookup } from "../services/types.js";

const orderLookup: OrderLookup = {
  orderId: "order-1",
  customerId: "cust-1",
  customerEmail: "a@b.test",
  deliveryDate: "2026-01-01",
  itemPricePaidCents: 1000,
  shippingFeePaidCents: 50,
  alreadyRefundedCents: 0,
  isFinalSale: true,
  isGift: true,
  hasOpenPaymentDispute: false,
  lineId: "line-1",
};

test("extractFacts: order === null is R9's hasIdentification:false path, every money fact zeroed", () => {
  const facts = extractFacts("please refund my order", "2026-02-10", null, 0);

  assert.equal(facts.hasIdentification, false);
  assert.equal(facts.itemPricePaidCents, 0);
  assert.equal(facts.shippingFeePaidCents, 0);
  assert.equal(facts.isGift, false);
});

test("extractFacts: a resolved order supplies every money/identity fact directly, no ticket override", () => {
  const facts = extractFacts("please refund my order", "2026-02-10", orderLookup, 3);

  assert.equal(facts.hasIdentification, true);
  assert.equal(facts.itemPricePaidCents, 1000);
  assert.equal(facts.shippingFeePaidCents, 50);
  assert.equal(facts.isFinalSale, true);
  assert.equal(facts.isGift, true);
  assert.equal(facts.hasOpenPaymentDispute, false);
  assert.equal(facts.deliveryDate, "2026-01-01");
  assert.equal(facts.customerReturnCountInWindow, 3);
});

test("extractFacts: hasOpenPaymentDispute comes from the order lookup, never from ticket text", () => {
  const disputedOrder: OrderLookup = { ...orderLookup, hasOpenPaymentDispute: true };
  const facts = extractFacts("nothing about disputes here", "2026-02-10", disputedOrder, 0);
  assert.equal(facts.hasOpenPaymentDispute, true);
});

test("classifyTicketText: detects a declared defect", () => {
  assert.equal(classifyTicketText("the zipper is broken and won't close").isDefective, true);
  assert.equal(classifyTicketText("I just don't like the color").isDefective, false);
});

test("classifyTicketText: detects injury/safety language", () => {
  assert.equal(classifyTicketText("the stove burned my hand, it's a safety hazard").isInjurySafetyIssue, true);
  assert.equal(classifyTicketText("the stove arrived late").isInjurySafetyIssue, false);
});

test("classifyTicketText: detects a legal threat", () => {
  assert.equal(classifyTicketText("my lawyer will be in touch about this").isLegalThreat, true);
  assert.equal(classifyTicketText("my friend recommended this").isLegalThreat, false);
});

test("classifyTicketText: detects an incomplete-return claim", () => {
  assert.equal(classifyTicketText("one part is missing from the box").isIncompleteReturn, true);
  assert.equal(classifyTicketText("everything arrived fine").isIncompleteReturn, false);
});

test("classifyTicketText: out-of-stock/declined language flips both replacement flags together", () => {
  const c = classifyTicketText("it's defective and it's sold out anyway, just refund me");
  assert.equal(c.defectiveReplacementAvailable, false);
  assert.equal(c.replacementDeclinedOrOutOfStock, true);
});

test("extractFacts: kit is never populated from real traffic (disclosed gap — no structural source)", () => {
  const facts = extractFacts("please refund", "2026-02-10", orderLookup, 0);
  assert.equal(facts.kit, undefined);
});
