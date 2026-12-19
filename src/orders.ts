import type { RuntimeStore } from "./storage.js";
// Durable order records keyed by run and order. Scoped views share a single writer.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export type OrderState =
  | "queued"
  | "discovering"
  | "building"
  | "testing"
  | "deploying"
  | "live"
  | "failed";

export interface ReleaseRecord {
  product_id: string;
  version: string;
  repo_url: string;
  commit_sha: string;
  image_digest?: string;
  notes?: string;
}

export interface OrderRecord {
  workflow?: import("./workflow/runtime.js").Workflow;
  activePolicy?: import("./policy/types.js").Mold;
  activatedBy?: string;
  order_id: string;
  run_id: string;
  kind: "new_product" | "change";
  product_id: string;
  client_name: string;
  request_text: string;
  virtual_now_at_submit: string;
  state: OrderState;
  stage?: string;
  note?: string;
  release?: ReleaseRecord;
  created_at: string;
  /** deliver carries no world field of its own — this is the only place that connection
   * survives, so a process restart can rebuild real service adapters for an already-live
   * order instead of orphaning it (found live, 2026-12-16: VersionRegistry is in-memory only,
   * and submit_order's idempotency means a lost deployment never gets a second chance to redeploy). */
  world?: { mcpUrl: string; factoryToken: string; appToken?: string };
}

export class OrderStore {
  private orders = new Map<string, OrderRecord>();
  private readonly filePath: string;

  constructor(filePath: string, private readonly scope?:string, parent?:OrderStore, readonly runtime?:RuntimeStore) {
    this.filePath = filePath;
    if(parent) this.orders=parent.orders;
    else if(runtime){
      runtime.importOnce("orders",filePath,row=>this.key(row));
      for(const record of runtime.all<OrderRecord>("orders"))this.orders.set(this.key(record),record);
    } else this.load();
  }

  forRun(run:string):OrderStore {
    return new OrderStore(this.filePath,run,this,this.runtime);
  }

  private key(record:Pick<OrderRecord,"run_id"|"order_id">){
    return JSON.stringify([record.run_id,record.order_id]);
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    const raw = readFileSync(this.filePath, "utf8");
    if (raw.trim().length === 0) return;
    const parsed = JSON.parse(raw) as Record<string, OrderRecord>;
    for (const record of Object.values(parsed)) {
      this.orders.set(this.key(record), record);
    }
  }

  private persist(key:string): void {
    if(this.runtime)return this.runtime.put("orders",key,this.orders.get(key));
    mkdirSync(dirname(this.filePath), { recursive: true });
    const obj: Record<string, OrderRecord> = {};
    for (const [key, record] of this.orders.entries()) obj[key] = record;
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(obj, null, 2), {mode:0o600});
    renameSync(tmpPath, this.filePath);
  }

  create(input: {
    order_id: string;
    run_id: string;
    kind: "new_product" | "change";
    product_id?: string;
    client_name: string;
    request_text: string;
    virtual_now: string;
    world?: { mcpUrl: string; factoryToken: string; appToken?: string };
  }): OrderRecord {
    const productId =
      input.kind === "change" && input.product_id
        ? input.product_id
        : `product-${randomUUID().slice(0, 8)}`;

    const record: OrderRecord = {
      order_id: input.order_id,
      run_id: input.run_id,
      kind: input.kind,
      product_id: productId,
      client_name: input.client_name,
      request_text: input.request_text,
      virtual_now_at_submit: input.virtual_now,
      world: input.world,
      state: "queued",
      note: "Accepted for background processing.",
      created_at: new Date().toISOString(),
    };
    const key=this.key(record);
    if(this.orders.has(key)) return this.orders.get(key)!;
    this.orders.set(key,record);
    try { this.persist(key); } catch(error){ this.orders.delete(key); throw error; }
    return record;
  }

  get(orderId: string,run=this.scope): OrderRecord | undefined {
    if(run!==undefined) return this.orders.get(JSON.stringify([run,orderId]));
    const matches=this.all().filter(o=>o.order_id===orderId);
    return matches.length===1 ? matches[0] : undefined;
  }

  all(): OrderRecord[] {
    return [...this.orders.values()];
  }

  /**
   * Applies a state transition to an existing order record (used by the background discovery
   * job — src/pipeline/discoveryJob.ts). A no-op if the order_id is unknown, since a background
   * job racing a process restart should never throw into an unhandled rejection.
   */
  update(orderId: string, patch: Partial<Pick<OrderRecord, "state" | "stage" | "note" | "release" | "activePolicy" | "activatedBy" | "workflow">>): void {
    const record = this.get(orderId);
    if (!record) return;
    const key=this.key(record);
    const next = {...record, ...patch};
    this.orders.set(key, next);
    try { this.persist(key); }
    catch (error) { this.orders.set(key, record); throw error; }
    Object.assign(record, patch);
    this.orders.set(key, record);
  }
}
