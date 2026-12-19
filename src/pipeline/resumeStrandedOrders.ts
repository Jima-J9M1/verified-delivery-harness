/**
 * Closes a real gap found 2026-12-18 while comparing this harness against published
 * harness-engineering writeups (HumanLayer's "12-Factor Agents": agents should be
 * pause-and-resumable like any long-running job). Checked directly: `reconcileLiveOrders.ts`
 * only restores orders already *live* when the process restarts — an order sitting in
 * `"discovering"`/`"building"`/`"testing"`/`"deploying"` when the process dies had nothing that
 * resumed it. It just hung forever, silently, with nothing in `order_status` explaining why.
 * This was not theoretical: the harness was genuinely restarted mid-run on 2026-12-16 (for the
 * relay backoff fix) while a real halden-trail run was open; it happened to land between orders
 * that time, but Friday's unseen-client build is a multi-minute, multi-model-call stage loop —
 * exactly the window a restart is most likely to land inside.
 *
 * Call this once at startup, after reconcileLiveOrders. For every order not yet `"live"` or
 * `"failed"`, it replays `dispatchOrder` — the exact same decision submit_order made the first
 * time (frontDoor.ts), using the `world` credentials persisted on the order record (see
 * `orders.ts`'s own comment on why `world` is persisted there at all).
 *
 * Disclosed, accepted limitation: this resumes by *re-running the job from scratch*, not from a
 * checkpoint — none of discoveryJob/knownEngineJob/releaseJob/productHomeJob persist progress
 * within a job, so there is no finer-grained resume point to restart from today. For the
 * known-engine and change-order paths this is safe to repeat (deploying the same version twice
 * is a no-op at the VersionRegistry). For the real discovery-driven path it repeats world_ask
 * calls (harmless to repeat, not free) and retries product-home repo creation, which fails
 * loudly on a repo-name collision rather than silently creating a duplicate — an honest failure,
 * not a corrupted one, and a strict improvement over leaving the order hung with no explanation.
 */

import type { OrderRecord, OrderStore } from "../orders.js";
import { dispatchOrder, type PipelineConfig } from "../frontDoor.js";

export function resumeStrandedOrders(
  orders: OrderStore,
  pipeline: PipelineConfig,
  dispatch: (record: OrderRecord, orders: OrderStore, pipeline: PipelineConfig) => void = dispatchOrder,
): OrderRecord[] {
  const stranded = orders.all().filter((record) => record.state !== "live" && record.state !== "failed");
  for (const record of stranded) {
    dispatch(record, orders, pipeline);
  }
  return stranded;
}
