/**
 * The front door's idempotency store — design: solution/architecture.md section 1.
 *
 * One row per key, written synchronously the moment a result is first computed, so a repeat
 * call under the same key always returns the stored first result instead of recomputing or
 * re-acting. Three key shapes share this one store:
 *   order:{order_id}      — guards submit_order
 *   delivery:{request_id} — guards deliver
 *   derived:{...}         — guards an event without its own id (e.g. approval.decided)
 *
 * Runtime uses SQLite. Legacy file callers remain supported.
 */
import type { RuntimeStore } from "./storage.js";
import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { mkdirSync } from "node:fs";

interface StoredRow {
  storedAt: string;
  result: unknown;
}

export class IdempotencyStore {
  private rows = new Map<string, StoredRow>();
  private readonly filePath: string;
  // Per-key promise chain so two near-simultaneous calls under the same key can't both decide
  // "nothing stored yet" and both run the side effect.
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(filePath: string, private readonly runtime?:RuntimeStore) {
    this.filePath = filePath;
    if(runtime)runtime.importOnce("results",filePath);
    else this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    const raw = readFileSync(this.filePath, "utf8");
    if (raw.trim().length === 0) return;
    const parsed = JSON.parse(raw) as Record<string, StoredRow>;
    for (const [key, row] of Object.entries(parsed)) {
      this.rows.set(key, row);
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const obj: Record<string, StoredRow> = {};
    for (const [key, row] of this.rows.entries()) obj[key] = row;
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(obj, null, 2));
    renameSync(tmpPath, this.filePath);
  }

  private read(key:string) {
    return this.runtime ? this.runtime.get<StoredRow>("results",key) : this.rows.get(key);
  }

  peek<T>(key: string): T | undefined {
    return this.read(key)?.result as T | undefined;
  }

  /**
   * Returns the stored result for `key` if one exists; otherwise runs `compute`, stores its
   * result, and returns that. `compute` runs at most once per key — the thing that makes a
   * repeat `submit_order`/`deliver`/derived-event call return the first result verbatim instead
   * of re-acting.
   */
  async getOrCompute<T>(key: string, compute: () => Promise<T>, cache: (result: T) => boolean = () => true): Promise<T> {
    const existing = this.read(key);
    if (existing) return existing.result as T;

    const inFlight = this.locks.get(key);
    if (inFlight) return inFlight as Promise<T>;

    const promise = (async () => {
      const result = await compute();
      if (!cache(result)) return result;
      const row={storedAt:new Date().toISOString(),result};
      if(this.runtime)this.runtime.put("results",key,row);
      else {
        this.rows.set(key,row);
        try{this.persist();}catch(error){this.rows.delete(key);throw error;}
      }
      return result;
    })();

    this.locks.set(key, promise);
    try {
      return await promise;
    } finally {
      this.locks.delete(key);
    }
  }
}

// Keyed by run_id + order_id together, not order_id alone: Sim Hours can reuse the same
// order_id across separate runs (observed directly with the factory-contract-check rehearsal's
// fixed "check-order-1"/"check-change-1"), and a stale idempotency row from a prior, now-closed
// run must never cause a genuinely new order in a new run to be silently skipped.
export const orderKey = (runId: string, orderId: string): string => runId.includes(":") || orderId.includes(":") ? "order-v2:"+JSON.stringify([runId,orderId]) : `order:${runId}:${orderId}`;
// runId is optional because deliver's documented contract schema carries no run_id field —
// only the relay transport can supply one (relayLoop.ts injects it from the inbox item itself).
// Without it, a reused request_id across separate runs (observed live, 2026-12-16, with real
// ticket ids like "TK-101") would replay a prior run's stale result instead of processing a
// genuinely new ticket in the new run.
export const deliveryKey = (requestId: string, productId: string, runId?: string): string =>
  "delivery:" + JSON.stringify([productId, runId ?? null, requestId]);
export const derivedKey = (service: string, ...parts: string[]): string =>
  `derived:${service}:${parts.join(":")}`;
