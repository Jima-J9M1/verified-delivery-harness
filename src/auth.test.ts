import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { verifyRequest } from "./auth.js";

const SECRET = `whsec_${Buffer.from("a-test-signing-secret-32-bytes!!").toString("base64")}`;
const WRONG_SECRET = `whsec_${Buffer.from("a-different-secret-32-bytes!!!!!").toString("base64")}`;

function sign(secret: string, body: Buffer, timestamp = new Date()) {
  const webhook = new Webhook(secret);
  const msgId = randomUUID();
  return {
    "webhook-id": msgId,
    "webhook-timestamp": Math.floor(timestamp.getTime() / 1000).toString(),
    "webhook-signature": webhook.sign(msgId, timestamp, body),
  };
}

test("a correctly signed request verifies", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const headers = sign(SECRET, body);
  const result = verifyRequest(headers, body, { secrets: [SECRET] });
  assert.deepEqual(result, { ok: true });
});

test("a request signed with the wrong secret is rejected", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const headers = sign(WRONG_SECRET, body);
  const result = verifyRequest(headers, body, { secrets: [SECRET] });
  assert.equal(result.ok, false);
});

test("a tampered body (signature no longer matches) is rejected", () => {
  const originalBody = Buffer.from(JSON.stringify({ amount: 100 }));
  const headers = sign(SECRET, originalBody);
  const tamperedBody = Buffer.from(JSON.stringify({ amount: 100000 }));
  const result = verifyRequest(headers, tamperedBody, { secrets: [SECRET] });
  assert.equal(result.ok, false);
});

test("missing webhook-signature header is rejected, not treated as unsigned", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const headers = sign(SECRET, body);
  const { "webhook-signature": _omit, ...rest } = headers;
  const result = verifyRequest(rest, body, { secrets: [SECRET] });
  assert.equal(result.ok, false);
});

test("a stale timestamp (older than the spec's 300s tolerance) is rejected", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const staleTimestamp = new Date(Date.now() - 10 * 60 * 1000);
  const headers = sign(SECRET, body, staleTimestamp);
  const result = verifyRequest(headers, body, { secrets: [SECRET] });
  assert.equal(result.ok, false);
});

test("an empty body (e.g. describe's input) still verifies when correctly signed", () => {
  const body = Buffer.alloc(0);
  const headers = sign(SECRET, body);
  const result = verifyRequest(headers, body, { secrets: [SECRET] });
  assert.deepEqual(result, { ok: true });
});

test("a request signed under either of two registered secrets verifies (one process, two endpoints)", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const signedUnderFirst = sign(SECRET, body);
  const signedUnderSecond = sign(WRONG_SECRET, body);
  assert.deepEqual(verifyRequest(signedUnderFirst, body, { secrets: [SECRET, WRONG_SECRET] }), { ok: true });
  assert.deepEqual(verifyRequest(signedUnderSecond, body, { secrets: [SECRET, WRONG_SECRET] }), { ok: true });
});

test("a request signed under neither registered secret is rejected", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const thirdSecret = `whsec_${Buffer.from("a-third-secret-not-registered!!!").toString("base64")}`;
  const headers = sign(thirdSecret, body);
  const result = verifyRequest(headers, body, { secrets: [SECRET, WRONG_SECRET] });
  assert.equal(result.ok, false);
});
