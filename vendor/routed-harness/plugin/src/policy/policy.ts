// The policy, loaded from policy.yaml (or the file in ROUTER_POLICY). Rules people agreed on; see POLICY.md.
// No engine imports this file (test T5).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Tier } from "../types.ts";
import { TIER_ORDER, rank } from "../types.ts";
import { parseYaml } from "../config/yaml.ts";
import { BY_TIER, MODELS } from "../pricing/prices.ts";
export { rank };

export interface Policy {
  file: string; version: string;
  floors: { path: string; min: Tier }[];
  minCallsBetweenSwitches: number; effortGraceCalls: number; extraThinkingTokens: number;
  budgetPerTask: number; allowedModels: string[]; failsafeModel: string;
  latency: { callP90Sec: number; taskSec: number };
  subtasks: { enabled: boolean; maxPerTask: number; timeoutSec: number };
}

/** "tier:strong" -> that tier's model; a plain id must be in the pool. */
const modelRef = (v: string, where: string) => {
  const id = v.startsWith("tier:") ? BY_TIER[v.slice(5) as Tier] : v;
  if (!id || !MODELS[id]) throw new Error(`${where}: "${v}" is not a model in models.yaml`);
  return id;
};
const int = (v: any, where: string) => {
  if (!Number.isInteger(v) || v < 0) throw new Error(`${where} must be a whole number >= 0`);
  return v as number;
};

export function loadPolicy(file: string): Policy {
  const y: any = parseYaml(readFileSync(file, "utf8"));
  // A renamed or missing key must stop the plugin, never load as "no rule" (interim incident A, floor-gone-quiet).
  const KNOWN: Record<string, string[]> = {
    "": ["version", "floors", "switching", "latency", "subtasks", "guard"],
    latency: ["target_call_p90_sec", "target_task_sec"],
    subtasks: ["enabled", "max_per_task", "timeout_sec"],
    switching: ["min_calls_between_switches", "effort_grace_calls", "extra_thinking_tokens"],
    guard: ["budget_per_task_usd", "allowed_models", "failsafe_model"],
  };
  for (const [section, keys] of Object.entries(KNOWN)) {
    const obj = section ? y[section] : y;
    if (!obj || typeof obj !== "object") throw new Error(`${file}: missing section "${section}"`);
    for (const k of keys) if (!(k in obj)) throw new Error(`${file}: missing key "${section ? section + "." : ""}${k}"`);
    for (const k of Object.keys(obj)) if (!keys.includes(k)) throw new Error(`${file}: unknown key "${section ? section + "." : ""}${k}" (renamed?)`);
  }
  if (!Array.isArray(y.floors)) throw new Error(`${file}: "floors" must be a list (write "floors: []" to have none)`);
  for (const [i, f] of y.floors.entries())
    for (const k of Object.keys(f ?? {})) if (!["path", "min"].includes(k)) throw new Error(`${file}: floors[${i}] has unknown key "${k}" (renamed?)`);
  const floors = y.floors.map((f: any, i: number) => {
    if (typeof f?.path !== "string" || !f.path) throw new Error(`${file}: floors[${i}].path missing`);
    if (!TIER_ORDER.includes(f.min)) throw new Error(`${file}: floors[${i}].min must be one of ${TIER_ORDER.join(", ")}`);
    return { path: f.path, min: f.min as Tier };
  });
  const sw = y.switching ?? {}, g = y.guard ?? {}, lat = y.latency ?? {}, st = y.subtasks ?? {};
  if (typeof st.enabled !== "boolean") throw new Error(`${file}: subtasks.enabled must be true or false`);
  const budget = g.budget_per_task_usd;
  if (typeof budget !== "number" || budget < 0) throw new Error(`${file}: guard.budget_per_task_usd must be a number >= 0`);
  const allowed = g.allowed_models === "all" || g.allowed_models == null
    ? Object.keys(MODELS)
    : (Array.isArray(g.allowed_models) ? g.allowed_models : [g.allowed_models])
        .map((m: unknown) => modelRef(String(m), `${file}: guard.allowed_models`));
  return {
    file, version: String(y.version ?? "unversioned"), floors,
    minCallsBetweenSwitches: int(sw.min_calls_between_switches, `${file}: switching.min_calls_between_switches`),
    effortGraceCalls: int(sw.effort_grace_calls, `${file}: switching.effort_grace_calls`),
    extraThinkingTokens: int(sw.extra_thinking_tokens, `${file}: switching.extra_thinking_tokens`),
    budgetPerTask: budget, allowedModels: allowed,
    failsafeModel: modelRef(String(g.failsafe_model ?? "tier:strong"), `${file}: guard.failsafe_model`),
    latency: { callP90Sec: int(lat.target_call_p90_sec, `${file}: latency.target_call_p90_sec`),
      taskSec: int(lat.target_task_sec, `${file}: latency.target_task_sec`) },
    subtasks: { enabled: st.enabled, maxPerTask: int(st.max_per_task, `${file}: subtasks.max_per_task`),
      timeoutSec: int(st.timeout_sec, `${file}: subtasks.timeout_sec`) },
  };
}

export const POLICY = loadPolicy(process.env.ROUTER_POLICY ?? fileURLToPath(new URL("../../policy.yaml", import.meta.url)));

export const maxTier = (a: Tier, b: Tier) => (rank(a) >= rank(b) ? a : b);

/** Floors are applied AFTER the engine, from file paths only, never from ticket text. */
export function floorFor(paths: string[]): { tier: Tier; rule: string } | null {
  let best: { tier: Tier; rule: string } | null = null;
  for (const f of POLICY.floors)
    if (paths.some((p) => p.startsWith(f.path) || p.includes("/" + f.path)))
      if (!best || rank(f.min) > rank(best.tier)) best = { tier: f.min, rule: `floor:${f.path}` };
  return best;
}
