import {normalizeResponse} from "./responses.js";
/**
 * Real calls against the Factory contract's own world MCP server (world.mcp_url +
 * world.factory_token from submit_order) — confirmed live against a real registered run, not
 * guessed from the brief's prose (unlike the first version of this file, which guessed
 * `world_brief`/`world_ask` and was wrong — see discover.ts's header and todo.md item 2 for that
 * history).
 *
 * CORRECTED a second time, mid live-run, from a fresh `tools/list` call against the real
 * server: the real tool list is `ask_person, helpdesk_customer_returns, helpdesk_get_ticket,
 * helpdesk_note, helpdesk_reply, helpdesk_set_status, mark_build_complete, payments_credit,
 * payments_exchange, payments_find_orders, payments_get_order, payments_label,
 * payments_refund, payments_replacement, policy_list, policy_read, practice_reset,
 * report_change_live, teamchat_get_approval, teamchat_post, teamchat_request_approval, view` —
 * this file's first version (the comment this replaces) guessed `payments_get`/
 * `payments_issue_credit`/`helpdesk_merge`/`helpdesk_search`, none of which exist; every real
 * `deliver` call this run made never got far enough to notice, since the ticket-payload schema
 * failed first (see frontDoor.ts/ticketing/types.ts for that fix).
 *
 * Two different response envelopes, confirmed live, not assumed:
 *   - Factory-contract tools (mark_build_complete, report_change_live, view, ask_person):
 *     `{ ok, data: <the actual fields>, error, grade }`.
 *   - Simulated-component tools (payments_*, teamchat_*, helpdesk_*) wrap one layer deeper:
 *     `{ ok, data: { status: "ok"|"error", replayed, response: <fields, or {error: "..."}>,
 *     tool } }` — `unwrapComponentCall` below is what the two tiers in the service adapters
 *     (realWorldServices.ts) both go through, so a component's fault injection surfaces as a
 *     normal thrown error. A confirmed-live "not found" business error — "order_unknown" /
 *     "ticket_unknown" / "channel_unknown" — is different in kind from every other component
 *     error: it is an expected outcome (the referenced entity genuinely doesn't exist), not a
 *     failure to get an answer, so `unwrapComponentCall`'s callers that look things up
 *     (`paymentsGetOrder`, `helpdeskGetTicket`) return `null` for exactly those two codes
 *     instead of throwing; every other component error still throws.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface WorldCredentials {
  mcpUrl: string;
  factoryToken: string;
}

function bearerFetch(token: string): typeof fetch {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
}

// One connected client per distinct (mcpUrl, factoryToken) pair — every call in a single order's
// lifecycle (discovery, build-complete, every deliver action) reuses the same connection rather
// than reconnecting per call.
const clients = new Map<string, Promise<Client>>();

export function clientFor(creds: WorldCredentials): Promise<Client> {
  const key = `${creds.mcpUrl}::${creds.factoryToken}`;
  const existing = clients.get(key);
  if (existing) return existing;
  const promise = (async () => {
    const transport = new StreamableHTTPClientTransport(new URL(creds.mcpUrl), {
      fetch: bearerFetch(creds.factoryToken),
    });
    const client = new Client({ name: "verified-delivery-harness", version: "1.0.0" });
    await client.connect(transport);
    return client;
  })();
  clients.set(key, promise);
  // A connect attempt that fails must not poison every later call with the same rejected
  // promise forever — evict it so the next call gets a fresh attempt instead of repeating a
  // stale failure (this environment's connection to simhours.10academy.org has shown real,
  // transient drops mid-session; see live-data.log's own retry-with-backoff around the relay
  // connection for the same reasoning applied to that transport).
  promise.catch(() => {
    if (clients.get(key) === promise) clients.delete(key);
  });
  return promise;
}

/** Retries a transient network failure a few times with backoff — the same class of
 * ConnectTimeoutError/"fetch failed" this session has seen intermittently against
 * simhours.10academy.org, confirmed transient (a plain `curl`/`fetch` retried a moment later
 * succeeds). Never retries a real tool-level error (data.status === "error", or ok: false) —
 * those are answers, not failures to get one, and retrying them would just repeat them. */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3, baseDelayMs = 500): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** attempt));
      }
    }
  }
  throw lastError;
}

interface FactoryEnvelope {
  ok: boolean;
  data: unknown;
  error: unknown;
}

function envelopeOf(result: { structuredContent?: unknown }): FactoryEnvelope {
  const sc = result.structuredContent as Partial<FactoryEnvelope> | undefined;
  if (!sc || typeof sc !== "object" || typeof sc.ok !== "boolean") {
    throw new Error(`Unexpected response envelope from the world MCP server: ${JSON.stringify(result)}`);
  }
  if (!sc.ok) {
    throw new Error(`World tool call failed: ${JSON.stringify(sc.error)}`);
  }
  return sc as FactoryEnvelope;
}

interface ComponentCallResult {
  status: "ok" | "error";
  replayed: boolean;
  response: unknown;
  tool: string;
}

/** The component error code of a failed call, or undefined if it didn't fail that way. */
function componentErrorCode(data: unknown): string | undefined {
  const d = data as Partial<ComponentCallResult> | undefined;
  if (!d || typeof d !== "object" || d.status !== "error") return undefined;
  const response = d.response as { error?: unknown } | undefined;
  return typeof response?.error === "string" ? response.error : undefined;
}

function unwrapComponentCall(data: unknown, toolName: string): unknown {
  const d = data as Partial<ComponentCallResult> | undefined;
  if (!d || typeof d !== "object" || typeof d.status !== "string" || !("response" in d)) {
    throw new Error(`${toolName}: unexpected component-call shape: ${JSON.stringify(data)}`);
  }
  if (d.status === "error") {
    const response = d.response as { error?: unknown } | undefined;
    throw new Error(`${toolName} failed: ${response?.error ?? JSON.stringify(response)}`);
  }
  return d.response;
}

export async function callFactoryTool(creds: WorldCredentials, name: string, args: Record<string, unknown>): Promise<unknown> {
  return withRetry(async () => {
    const client = await clientFor(creds);
    const result = await client.callTool({ name, arguments: args });
    return envelopeOf(result as { structuredContent?: unknown }).data;
  });
}

export async function callComponentTool(creds: WorldCredentials, name: string, args: Record<string, unknown>): Promise<unknown> {
  const data = await callFactoryTool(creds, name, args);
  return normalizeResponse(name,unwrapComponentCall(data, name),args);
}

/**
 * Like callComponentTool, but a "not found" business error (one of `notFoundCodes`) returns
 * `null` instead of throwing — for a lookup where "this id doesn't exist" is an expected,
 * meaningful outcome (R9's hasIdentification:false path), not a failure to get an answer.
 */
async function callComponentToolOrNull(
  creds: WorldCredentials,
  name: string,
  args: Record<string, unknown>,
  notFoundCodes: string[],
): Promise<unknown | null> {
  const data = await callFactoryTool(creds, name, args);
  if (process.env.HARNESS_DEBUG_LOG_TICKET_PAYLOAD === "1") {
    console.error(`[debug] ${name} args=${JSON.stringify(args)} raw=${JSON.stringify(data)}`);
  }
  const code = componentErrorCode(data);
  if (code && notFoundCodes.includes(code)) return null;
  return normalizeResponse(name,unwrapComponentCall(data, name),args);
}

export interface Release {
  version: string;
  repoUrl?: string | null;
  commitSha?: string | null;
  notes?: string | null;
}

/**
 * Real `ask_person` — confirmed live, the only real discovery tool: there is no `world_brief` or
 * `world_ask` (the first version of this file guessed those names and was wrong; see this file's
 * header). A Factory-contract-tier tool (`{ok, data, error, grade}`), same tier as
 * mark_build_complete/report_change_live/view — not a component tool, so no "not found" code to
 * special-case. Output shape unconfirmed against a live success (this environment holds no real
 * run token right now): checked in the order a Factory-style field would most plausibly take,
 * same disclosed-guess pattern as teamchatRequestApproval's approval id.
 */
export async function askPerson(creds: WorldCredentials, personaId: string, question: string): Promise<string> {
  const data = await callFactoryTool(creds, "ask_person", { persona_id: personaId, question });
  const r = data as Record<string, unknown> | null;
  // "reply" confirmed live, 2026-12-16, against the real halden-trail run: {"persona_id":
  // "rosa","reply":"..."}. answer/response/text were guesses; kept as fallbacks in case a
  // different persona/tool version answers differently.
  const answer = r?.reply ?? r?.answer ?? r?.response ?? r?.text;
  if (typeof answer !== "string") {
    throw new Error(`ask_person: could not find an answer string in ${JSON.stringify(data)}`);
  }
  return answer;
}

export interface ViewPersona {
  personId: string;
  role: string;
}

export interface ViewResult {
  personas: ViewPersona[];
  requestText: string;
}

/**
 * Real `view` — confirmed live, 2026-12-17, against the free `factory-contract-check`
 * rehearsal world's factory token: a Factory-contract-tier tool (same `{ok, data, error, grade}`
 * envelope as ask_person/mark_build_complete), not documented under that name in the brief's own
 * "world's tools" table (which names `world_brief`), but carrying exactly what that table
 * describes `world_brief` as returning: `data.personas` (each `{id, role, display_name,
 * suggested_questions}`) is "the list of people you can ask, with their roles", and
 * `data.scenario.instruction_md` is the client's own brief text. This is what makes discovery
 * generalize to Friday's unseen client at all — the previous version of this file only ever
 * returned Halden Trail's own hardcoded roster (realWorldClient.ts's HALDEN_TRAIL_ROSTER),
 * which cannot know Friday's real people. Not yet confirmed against a real named-client world
 * (only this generic stub, whose one persona was "sam, shop-owner") — kept as a best-effort read
 * with realWorldClient.ts falling back to the hardcoded roster if personas comes back empty,
 * rather than assume this generalizes with no real-client evidence yet.
 */
export async function viewWorld(creds: WorldCredentials): Promise<ViewResult> {
  const data = await callFactoryTool(creds, "view", {});
  const d = data as Record<string, unknown> | null;
  const personasRaw = Array.isArray(d?.personas) ? (d!.personas as unknown[]) : [];
  const personas: ViewPersona[] = personasRaw
    .map((p) => p as Record<string, unknown>)
    .filter((p) => typeof p.id === "string")
    .map((p) => ({
      personId: p.id as string,
      role: typeof p.role === "string" ? p.role : typeof p.display_name === "string" ? p.display_name : "",
    }));
  const scenario = d?.scenario as Record<string, unknown> | undefined;
  const requestText = typeof scenario?.instruction_md === "string" ? scenario.instruction_md : "";
  return { personas, requestText };
}

export async function markBuildComplete(creds: WorldCredentials, orderId: string, release: Release): Promise<void> {
  await callFactoryTool(creds, "mark_build_complete", {
    order_id: orderId,
    release: {
      version: release.version,
      repo_url: release.repoUrl ?? null,
      commit_sha: release.commitSha ?? null,
      notes: release.notes ?? null,
    },
  });
}

export async function reportChangeLive(
  creds: WorldCredentials,
  orderId: string,
  version: string,
  commitSha?: string | null,
): Promise<void> {
  await callFactoryTool(creds, "report_change_live", { order_id: orderId, version, commit_sha: commitSha ?? null });
}

export interface OrderLine {
  lineId: string;
  sku: string;
  name: string;
  paidCents: number;
  listPriceCents: number;
  isFinalSale: boolean;
  /** Present only when this line is a kit: part id -> that part's list price, in cents. */
  kitListPricesCents?: Record<string, number>;
  refundedCents: number;
  creditedCents: number;
  remainingCents: number;
}

export interface RealOrder {
  orderId: string;
  customer: string;
  email: string;
  deliveredOn: string | null; // ISO date, virtual time; null if not yet delivered
  isGift: boolean;
  hasOpenPaymentDispute: boolean;
  lines: OrderLine[];
}

function readOrderLine(raw: unknown): OrderLine {
  const r = raw as Record<string, unknown>;
  const kit = r.kit as Record<string, unknown> | null | undefined;
  return {
    lineId: String(r.line_id),
    sku: String(r.sku ?? ""),
    name: String(r.name ?? ""),
    paidCents: Number(r.paid ?? 0),
    listPriceCents: Number(r.list_price ?? 0),
    isFinalSale: Boolean(r.final_sale),
    kitListPricesCents:
      kit && typeof kit === "object"
        ? Object.fromEntries(Object.entries(kit).map(([k, v]) => [k, Number(v)]))
        : undefined,
    refundedCents: Number(r.refunded ?? 0),
    creditedCents: Number(r.credited ?? 0),
    remainingCents: Number(r.remaining ?? 0),
  };
}

/** Real `payments_get_order`. Returns null for a confirmed "order_unknown" — not a failure to
 * get an answer, but R9's hasIdentification:false case: the order genuinely doesn't exist. */
export async function paymentsGetOrder(creds: WorldCredentials, orderId: string): Promise<RealOrder | null> {
  const response = await callComponentToolOrNull(creds, "payments_get_order", { order_id: orderId }, ["order_unknown"]);
  if (response === null) return null;
  const r = response as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.map(readOrderLine) : [];
  return {
    orderId,
    customer: String(r.customer ?? ""),
    email: String(r.email ?? ""),
    deliveredOn: typeof r.delivered_on === "string" ? r.delivered_on : null,
    isGift: Boolean(r.gift),
    hasOpenPaymentDispute: Boolean(r.dispute_open),
    lines,
  };
}

/** The real tool requires a specific order line, not just an order — SHIP is the shipping-fee
 * line; every other line is a real item. extract.ts picks which line a ticket is about. */
export async function paymentsRefund(
  creds: WorldCredentials,
  orderId: string,
  lineId: string,
  amountCents: number,
  reason: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "payments_refund", {
    order_id: orderId,
    line_id: lineId,
    amount: amountCents,
    reason,
    idempotency_key: idempotencyKey,
  });
}

/** Real `payments_credit` (never `payments_issue_credit`, which doesn't exist) — also needs the
 * line and the customer id receiving the credit, not just the order. */
export async function paymentsCredit(
  creds: WorldCredentials,
  orderId: string,
  lineId: string,
  customer: string,
  amountCents: number,
  reason: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "payments_credit", {
    order_id: orderId,
    line_id: lineId,
    customer,
    amount: amountCents,
    reason,
    idempotency_key: idempotencyKey,
  });
}

export async function paymentsReplacement(
  creds: WorldCredentials,
  orderId: string,
  lineId: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "payments_replacement", { order_id: orderId, line_id: lineId, idempotency_key: idempotencyKey });
}

export async function helpdeskReply(
  creds: WorldCredentials,
  ticketId: string,
  text: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "helpdesk_reply", { ticket_id: ticketId, text, idempotency_key: idempotencyKey });
}

export async function helpdeskNote(
  creds: WorldCredentials,
  ticketId: string,
  text: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "helpdesk_note", { ticket_id: ticketId, text, idempotency_key: idempotencyKey });
}

/** Real status enum: open | waiting_on_customer | with_person | solved — identical names to
 * HelpDeskStatus already; no remapping (the prior "pending"/"open"/"closed" mapping here was a
 * guess that didn't match the real tool and would have thrown on every call). */
export async function helpdeskSetStatus(
  creds: WorldCredentials,
  ticketId: string,
  status: "open" | "waiting_on_customer" | "with_person" | "solved",
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "helpdesk_set_status", { ticket_id: ticketId, status, idempotency_key: idempotencyKey });
}

export interface RealTicket {
  ticketId: string;
  customer: string;
  orderId: string;
  channel: string;
  text: string;
  status: string;
  replyCount: number;
  mergedInto: string | null;
}

/** Real `helpdesk_get_ticket`. Returns null for a confirmed "ticket_unknown" — not a failure to
 * get an answer, but a genuinely nonexistent ticket (seen live, repeatedly, this run). */
export async function helpdeskGetTicket(creds: WorldCredentials, ticketId: string): Promise<RealTicket | null> {
  const response = await callComponentToolOrNull(creds, "helpdesk_get_ticket", { ticket_id: ticketId }, ["ticket_unknown"]);
  if (response === null) return null;
  const r = response as Record<string, unknown>;
  return {
    ticketId,
    customer: String(r.customer ?? ""),
    orderId: String(r.order_id ?? ""),
    channel: String(r.channel ?? ""),
    text: String(r.text ?? ""),
    status: String(r.status ?? ""),
    replyCount: Number(r.reply_count ?? 0),
    mergedInto: typeof r.merged_into === "string" ? r.merged_into : null,
  };
}

/** Real `helpdesk_customer_returns` — how many returns this customer made in the last `days`
 * days (R11's repeat-return threshold), from the help desk's own records, not a ticket field. */
export async function helpdeskCustomerReturns(creds: WorldCredentials, customer: string, days: number): Promise<number> {
  const response = await callComponentTool(creds, "helpdesk_customer_returns", { customer, days });
  const r = response as Record<string, unknown> | null;
  const count = r?.count;
  return typeof count === "number" ? count : Array.isArray(r?.returns) ? (r.returns as unknown[]).length : 0;
}

export interface ApprovalRequested {
  approvalId: string;
}

export async function teamchatRequestApproval(
  creds: WorldCredentials,
  channel: string,
  subject: string,
  amountCents: number,
  reason: string,
  idempotencyKey: string,
): Promise<ApprovalRequested> {
  const response = await callComponentTool(creds, "teamchat_request_approval", {
    channel,
    subject,
    amount: amountCents,
    reason,
    idempotency_key: idempotencyKey,
  });
  // DISCLOSED ASSUMPTION: a success response's field name for the approval's own id has not
  // been confirmed against a live success case (every live probe this build has run against hit
  // a seeded "channel_unknown" error first — see todo.md). Checked in the order a Factory-style
  // snake_case field would most plausibly take; throws with the full payload rather than
  // silently misreading one, so a wrong guess here fails loud instead of quietly losing the
  // correlation id a later approval.decided webhook needs to match against OutstandingStore.
  const r = response as Record<string, unknown> | null;
  const approvalId = r?.approval_id ?? r?.id;
  if (typeof approvalId !== "string") {
    throw new Error(`teamchat_request_approval: could not find an approval id in ${JSON.stringify(response)}`);
  }
  return { approvalId };
}

export async function teamchatPost(
  creds: WorldCredentials,
  channel: string,
  text: string,
  idempotencyKey: string,
): Promise<void> {
  await callComponentTool(creds, "teamchat_post", { channel, text, idempotency_key: idempotencyKey });
}
