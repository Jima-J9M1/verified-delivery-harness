/**
 * The relay client loop: long-poll -> ack -> dispatch -> reply, forever (or until `signal` aborts
 * between polls). One bad item never kills the loop — every step past the poll is caught and
 * turned into either a reply or a logged, swallowed error, so a single malformed or failing item
 * can't take the whole endpoint down for every item after it.
 */

import type { RuntimeStore } from "../storage.js";
import type { InboxItem, RelayConnection, ReplyPayload, ToolDispatcher } from "./types.js";

export interface RelayLoopOptions {
  store?: RuntimeStore;
  recover?: boolean;
  reconnectAfter?: number;
  waitS?: number;
  signal?: AbortSignal;
  onPoll?: () => void;
  onItem?: (item: InboxItem) => void;
  onError?: (error: unknown, item?: InboxItem) => void;
}

export async function runRelayLoop(
  connection: RelayConnection,
  dispatch: ToolDispatcher,
  opts: RelayLoopOptions = {},
): Promise<void> {
  const waitS = opts.waitS ?? 20;
  // Only one of the two pollers drains the backlog at startup.
  const backlog=opts.recover ? opts.store?.pending() ?? [] : [];
  let failures=0;
  let backoffMs = 1000;
  while (!opts.signal?.aborted) {
    if(opts.recover && opts.store && !backlog.length)backlog.push(...opts.store.due());
    let item: InboxItem | null;
    try {
      item = backlog.shift() ?? null;
      if(!item){
        item=await connection.inboxNext(waitS);
        opts.onPoll?.();
      }
    } catch (error) {
      opts.onError?.(error);
      if(++failures >= (opts.reconnectAfter??Infinity))throw error;
      // A failed poll must back off before retrying: without this, a sustained connect
      // failure retries in a tight loop with no delay, which risks looking like abuse to
      // the far end and never recovers on its own the way a single transient blip would.
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, process.env.HARNESS_SHIFT === "1" ? 5000 : 30_000);
      continue;
    }
    failures=0;
    backoffMs = 1000;
    if (!item) continue;

    opts.onItem?.(item);
    const durable = item.kind==="webhook" ||
      (item.kind==="call" && (item.tool==="deliver" || item.tool==="submit_order"));
    let id:string|undefined;
    try {
      if(durable) id=opts.store?.enqueue(item);
    }catch(error){
      opts.onError?.(error,item);
      continue; // storage failure or conflicting ID: do not acknowledge
    }

    try {
      await connection.ack(item.message_id);
    } catch (error) {
      opts.onError?.(error, item);
    }

    const work=()=>handleItem(item,dispatch);
    let payload:ReplyPayload;
    try {
      payload=await (id ? opts.store!.dispatch(id,work) : work());
    }catch(error){
      if(id){
        opts.onError?.(error,item);
        opts.store!.defer(id);
        continue;
      }
      payload={error:{code:"internal_error",message:String(error).slice(0,500)}};
    }
    let replied=false;
    for(let attempt=0;attempt<3;attempt++){
      try{
        await connection.reply(item.message_id,payload);
        replied=true;
        break;
      }catch(error){
        opts.onError?.(error,item);
        const code=Number((error as {code?:number})?.code);
        if(attempt===2 || !(error instanceof TypeError || code>=500))break;
        await new Promise(resolve=>setTimeout(resolve,100*(attempt+1)));
      }
    }
    if(id){
      if(replied)opts.store!.complete(id);
      else opts.store!.defer(id);
    }
  }
}

async function handleItem(item: InboxItem, dispatch: ToolDispatcher): Promise<ReplyPayload> {
  switch (item.kind) {
    case "call":
    case "health": {
      if (!item.tool) {
        return {
          error: { code: "missing_tool", message: `inbox item ${item.message_id} has kind ${item.kind} but no tool` },
        };
      }
      // deliver's own contract schema carries no run_id, but Sim Hours reuses request_id across
      // separate runs (found live, 2026-12-16: a prior run's stale "rejected" idempotency row
      // for request_id "TK-101" was replayed verbatim for a brand-new run's real ticket of the
      // same id). The relay item is the only place run_id is actually available, so it's
      // injected here for delivery and status. Describe and submit_order do not need
      // it (submit_order already gets a real run_id straight from its own documented args).
      // item.run_id has come through as a real null on at least one synthetic contract-check
      // item (not just "absent") — Zod's .optional() rejects null, only undefined, so it must
      // be normalized here rather than passed through raw (found live, 2026-12-16: this crashed
      // deliver's own "answers" contract-check rule immediately after adding the run_id field).
      const args =
        (item.tool === "deliver" || item.tool === "order_status") ? { ...item.args, run_id: item.run_id ?? undefined } : (item.args ?? {});
      return dispatch(item.tool, args);
    }
    case "webhook":
      if(process.env.HARNESS_SHIFT==="1")await (await import("../workflow/shift.js")).shiftWebhook(item);
      // The relay expects an empty webhook response.
      return { output: {} };
    case "probe":
      // Disclosed gap: a probe's `request` shape isn't confirmed against a real example yet.
      // Answered 200 rather than leaving Sim Hours' probe unanswered.
      return { output: { status: 200, body: {} } };
    default: {
      const unknownKind: string = item.kind;
      return { error: { code: "unknown_kind", message: `unrecognized inbox item kind: ${unknownKind}` } };
    }
  }
}
