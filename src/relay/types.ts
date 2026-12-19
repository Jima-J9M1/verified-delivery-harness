/**
 * Relay transport (architecture.md section 1, "Relay transport"): confirmed live against the
 * real relay server (scripts/relay-probe.mjs, 2026-12-15) rather than guessed from the brief —
 * the brief never documents this path at all, since Sim Hours' own `endpoint_register` only
 * exists as a live platform feature, not something the brief's text describes.
 *
 * Unlike https transport, our harness makes the outbound connection, so a host-egress allowlist
 * on Sim Hours' side never applies to us — see solution/architecture.md section 1 for why https
 * transport over a tunnel host (ngrok) fails the contract check before ever reaching our server.
 */

export interface InboxItem {
  message_id: string;
  run_id: string;
  kind: "call" | "webhook" | "probe" | "health";
  /** Present for kind "call" and "health" — a Factory contract tool name and its arguments. */
  tool?: string;
  args?: Record<string, unknown>;
  /** Present for kind "webhook" — an inbound run webhook delivered through the relay instead of a signed POST. */
  type?: string;
  webhook_id?: string;
  body?: Record<string, unknown>;
  /** Present for kind "probe" — a generic synthetic check (architecture.md glossary note: http/graphql/mcp/webhook). */
  request?: Record<string, unknown>;
  deadline?: string;
}

export type ReplyPayload = { output?: Record<string, unknown>; error?: { code: string; message?: string } };

export interface RelayConnection {
  /** Long-polls for the next pending item; null when none arrived within waitS. */
  inboxNext(waitS?: number): Promise<InboxItem | null>;
  /** Marks an item as being worked on, so it isn't handed out again before its 30s redelivery window. */
  ack(messageId: string): Promise<void>;
  reply(messageId: string, payload: ReplyPayload): Promise<void>;
  close(): Promise<void>;
}

/** Dispatches one Factory contract tool call into the real front door, in-process. */
export type ToolDispatcher = (tool: string, args: Record<string, unknown>) => Promise<ReplyPayload>;
