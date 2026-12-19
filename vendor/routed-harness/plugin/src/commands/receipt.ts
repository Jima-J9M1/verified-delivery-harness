// The receipt: what routing did and what it cost, next to what config A (one strong model) would have cost.
import { MODELS, BY_TIER } from "../pricing/prices.ts";
import type { ModelInfo } from "../types.ts";

export interface CallRecord { model: string; input: number; output: number; cacheRead: number; cacheWrite: number; piCost: number }

const M = 1e6;
/** List-price cost of one call on model m (prices.ts). Used because free models bill 0. */
export const listCost = (r: CallRecord, m: ModelInfo) =>
  (r.input * m.input + r.cacheRead * m.read + r.cacheWrite * Math.max(m.input, m.write) + r.output * m.output) / M;

export interface Receipt {
  calls: number; switches: number; effortRaises: number;
  byModel: Record<string, { calls: number; tokens: number; cost: number }>;
  paid: number;            // what the provider charged: 0 on free tiers (ROUTER_PAID=free), else Pi's computed cost
  piReportedCost: number;  // Pi's own cost figure, computed from the prices Pi has for each model
  listCost: number; cacheHitRate: number;
  configACost: number; savingVsA: number;    // estimate: same tokens and cache pattern on the strong model
  rules: Record<string, number>; off: boolean;
}

export function buildReceipt(calls: CallRecord[], rules: string[], off: boolean, aModel = BY_TIER.strong, paidFree = false): Receipt {
  const byModel: Receipt["byModel"] = {};
  let piCost = 0, list = 0, read = 0, prompt = 0, a = 0;
  const A = MODELS[aModel];
  for (const r of calls) {
    const m = MODELS[r.model];
    const c = m ? listCost(r, m) : r.piCost;
    const b = (byModel[r.model] ??= { calls: 0, tokens: 0, cost: 0 });
    b.calls++; b.tokens += r.input + r.cacheRead + r.cacheWrite + r.output; b.cost += c;
    piCost += r.piCost; list += c; read += r.cacheRead; prompt += r.input + r.cacheRead + r.cacheWrite;
    if (A) a += listCost(r, A);
  }
  const count: Record<string, number> = {};
  for (const x of rules) { const k = x.split(" ")[0]; count[k] = (count[k] ?? 0) + 1; }
  return {
    calls: calls.length, switches: rules.filter((x) => x.startsWith("switch:")).length,
    effortRaises: rules.filter((x) => x.startsWith("effort:")).length,
    byModel, paid: paidFree ? 0 : piCost, piReportedCost: piCost, listCost: list, cacheHitRate: prompt ? read / prompt : 0,
    configACost: a, savingVsA: a ? 1 - list / a : 0, rules: count, off,
  };
}

const usd = (x: number) => `$${x.toFixed(4)}`;
export function formatReceipt(r: Receipt): string {
  const rows = Object.entries(r.byModel).map(([id, b]) => `  ${id.padEnd(34)} ${String(b.calls).padStart(4)} calls ${String(b.tokens).padStart(10)} tok  ${usd(b.cost)}`);
  return [
    `Routing receipt${r.off ? " (routing OFF)" : ""}`,
    ...rows,
    `  calls ${r.calls}, switches ${r.switches}, effort raises ${r.effortRaises}, cache hit ${(r.cacheHitRate * 100).toFixed(1)}%`,
    `  paid ${usd(r.paid)}; cost at list prices ${usd(r.listCost)} (estimate)`,
    `  same work on config A's model (estimate) ${usd(r.configACost)}, saving ${(r.savingVsA * 100).toFixed(1)}%`,
  ].join("\n");
}
