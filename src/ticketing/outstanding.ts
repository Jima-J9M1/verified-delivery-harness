// Persist the locked decision and completed effects through retries and restarts.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Decision } from "../policy/types.js";

import type { ApprovalDecidedPayload, DeliverResult } from "./types.js";

type Step = "primary" | "reply" | "status";
export type RunStep = (step: Step, effect: () => Promise<void>) => Promise<void>;

export interface OutstandingAction {
  resolution?: ApprovalDecidedPayload["decision"];
  completed?: Step[];
  resolved?: boolean;
  ticketId: string;
  orderRef: string;
  /** The order line the eventual approval acts on (real payments_* tools need this). */
  lineId: string;
  /** The customer id receiving a credit, if the decision is store_credit. */
  customer: string;
  moldVersion: string;
  decision: Decision;
}

export class OutstandingStore {
  private rows = new Map<string, OutstandingAction>();
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    const raw = readFileSync(this.filePath, "utf8");
    if (raw.trim().length === 0) return;
    const parsed = JSON.parse(raw) as Record<string, OutstandingAction>;
    for (const [key, row] of Object.entries(parsed)) this.rows.set(key, row);
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const obj: Record<string, OutstandingAction> = {};
    for (const [key, row] of this.rows.entries()) obj[key] = row;
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(obj, null, 2));
    renameSync(tmpPath, this.filePath);
  }

  store(approvalId: string, action: OutstandingAction): void {
    if (this.rows.has(approvalId)) return;
    this.rows.set(approvalId, action);
    this.persist();
  }

  private active = new Map<string, Promise<DeliverResult>>();

  async resolve(
    { approvalId: id, decision }: ApprovalDecidedPayload,
    execute: (action: OutstandingAction, step: RunStep) => Promise<DeliverResult>,
  ): Promise<DeliverResult> {
    const action = this.rows.get(id);
    if (!action) return { status: "rejected", summary: "Unknown approval." };
    if (action.resolution && action.resolution !== decision) {
      return { status: "rejected", summary: "Conflicting approval decision." };
    }
    if (action.resolved) return { status: "handled", summary: "Approval already resolved." };
    const running = this.active.get(id);
    if (running) return running;
    action.resolution = decision;
    action.completed ??= [];
    this.persist();
    const step: RunStep = async (name, effect) => {
      if (action.completed!.includes(name)) return;
      await effect();
      action.completed!.push(name);
      this.persist();
    };
    const pending = Promise.resolve().then(() => execute(action, step));
    this.active.set(id, pending);
    try {
      const result = await pending;
      action.resolved = true;
      this.persist();
      return result;
    } finally {
      this.active.delete(id);
    }
  }
}
