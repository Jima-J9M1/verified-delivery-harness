// Stay vs switch vs effort, input side (+ output where it differs). See SCENARIOS.md for the formulas.
import type { ModelInfo, State, Estimate } from "../types.ts";

const M = 1e6;
// A first send is never cheaper than plain input (finding F3: Pi lists Gemini write below input).
export const writePrice = (m: ModelInfo) => Math.max(m.input, m.write);

export const isWarm = (s: State, cur: ModelInfo) => !s.compacted && s.secondsSinceLastCall < cur.ttlSec;

/** Tokens the current model can still read from cache on the next call. */
export const warmTokens = (s: State, cur: ModelInfo) =>
  s.compacted ? (s.warmAfterCompaction ?? 0) : isWarm(s, cur) ? s.prefixTokens : 0;

/** STAY = warm part at read price + the rest at write price. */
export function stayCost(s: State, cur: ModelInfo): number {
  const total = s.prefixTokens + s.newTokens;
  const w = Math.min(warmTokens(s, cur), total);
  return (w * cur.read + (total - w) * writePrice(cur)) / M;
}

/** SWITCH = whole prefix at the new model's first-send price (new model assumed cold). */
export const switchCost = (s: State, to: ModelInfo) => ((s.prefixTokens + s.newTokens) * writePrice(to)) / M;

/** Raising effort keeps the model but adds thinking output. On Anthropic models it also invalidates the cached
 *  messages (only system prompt + tools stay warm), per Anthropic's prompt-caching docs. Local test F5 kept the cache,
 *  but that was Ollama, not a billed provider. */
export function effortCost(s: State, cur: ModelInfo, extraOutputTokens: number): number {
  const out = (extraOutputTokens * cur.output) / M;
  if (!cur.effortChangeResetsMessages || !isWarm(s, cur)) return stayCost(s, cur) + out;
  const total = s.prefixTokens + s.newTokens, w = Math.min(s.systemTokens ?? 0, total);
  return (w * cur.read + (total - w) * writePrice(cur)) / M + out;
}

/** Saving on each call after a switch, prefix treated as constant. */
export function perCallSaving(s: State, cur: ModelInfo, to: ModelInfo): number {
  const t = s.prefixTokens + s.newTokens, n = s.newTokens;
  const onCur = t * cur.read + n * writePrice(cur);
  const onTo = t * to.read + n * writePrice(to);
  return (onCur - onTo) / M;
}

export function estimate(s: State, cur: ModelInfo, to?: ModelInfo): Estimate {
  const stay = stayCost(s, cur), warm = isWarm(s, cur);
  if (!to) return { stay, warm };
  const sw = switchCost(s, to);
  let paybackCalls = 0;
  if (sw > stay) {
    const save = perCallSaving(s, cur, to);
    paybackCalls = save > 0 ? (sw - stay) / save : Infinity;
  }
  return { stay, switch: sw, paybackCalls, warm };
}

/** What the provider actually billed for the input side, from reported usage. */
export const billedInput = (u: { input: number; cacheRead: number; cacheWrite: number }, m: ModelInfo) =>
  (u.input * m.input + u.cacheRead * m.read + u.cacheWrite * m.write) / M;

export const estimateError = (est: number, billed: number) => (est - billed) / billed;
