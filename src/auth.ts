/**
 * Verifies that an incoming call actually came from Sim Hours, before the payload is trusted.
 *
 * The brief's own Factory contract v1 text describes a custom scheme:
 *   Authorization: Bearer <registration secret>
 *   X-SimHours-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 * That is NOT what the live platform actually does. A real Sim Hours registration (2026-12-15)
 * issued a `whsec_...` secret and a Standard Webhooks verification example
 * (https://www.standardwebhooks.com/) instead: `webhook-id`/`webhook-timestamp`/
 * `webhook-signature` headers, base64 HMAC-SHA256 over `"<id>.<unix seconds>.<raw body>"`. Live
 * ground truth from the actual registered endpoint overrides the brief's text here — this file
 * implements the real mechanism, not the one solution/architecture.md section 1 originally
 * assumed (that doc is corrected to match).
 *
 * Verification runs against the raw request bytes — never the parsed body — because a
 * signature is only meaningful over exactly what was sent. `standardwebhooks` (the official TS
 * port of the same spec the registration's own Python example used) does the actual
 * constant-time HMAC comparison and the ±300s timestamp tolerance; this module's job is just
 * wiring it to our headers and turning a thrown error into a reason string for the 401 body.
 *
 * One running process can sit behind more than one Sim Hours endpoint registration (e.g. a
 * `contract-check` self-test endpoint and a `factory` front door endpoint pointed at the same
 * URL) — each gets issued its own distinct secret. `secrets` therefore accepts more than one;
 * a request verifies if it matches any of them, tried in order.
 */

import { Webhook, WebhookVerificationError } from "standardwebhooks";

export interface AuthConfig {
  /** The whsec_... signing secret(s) Sim Hours showed once at registration, one per endpoint. */
  secrets: string[];
}

export type AuthResult = { ok: true } | { ok: false; reason: string };

export function verifyRequest(
  headers: { "webhook-id"?: string; "webhook-timestamp"?: string; "webhook-signature"?: string },
  rawBody: Buffer,
  config: AuthConfig,
): AuthResult {
  const webhookHeaders = {
    "webhook-id": headers["webhook-id"] ?? "",
    "webhook-timestamp": headers["webhook-timestamp"] ?? "",
    "webhook-signature": headers["webhook-signature"] ?? "",
  };
  let lastReason = "signature verification failed";
  for (const secret of config.secrets) {
    try {
      new Webhook(secret).verify(rawBody, webhookHeaders, { jsonParse: false });
      return { ok: true };
    } catch (error) {
      lastReason = error instanceof WebhookVerificationError ? error.message : lastReason;
    }
  }
  return { ok: false, reason: lastReason };
}
