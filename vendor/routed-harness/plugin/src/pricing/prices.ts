// The model pool, loaded from models.yaml (or the file in ROUTER_MODELS). The engine may read this; it is not policy.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ModelInfo, Tier } from "../types.ts";
import { TIER_ORDER } from "../types.ts";
import { parseYaml } from "../config/yaml.ts";

export interface ProviderDef { name: string; base_url: string; api_key_env: string; api: string }
export interface Pool { file: string; models: Record<string, ModelInfo>; byTier: Record<Tier, string>; providers: ProviderDef[] }

const num = (o: any, k: string, where: string) => {
  if (typeof o[k] !== "number" || !(o[k] >= 0)) throw new Error(`${where}: "${k}" must be a number >= 0`);
  return o[k] as number;
};

export function loadPool(file: string): Pool {
  const y: any = parseYaml(readFileSync(file, "utf8"));
  const models: Record<string, ModelInfo> = {};
  for (const [i, m] of (y.models ?? []).entries()) {
    const where = `${file}: models[${i}]`;
    if (typeof m?.id !== "string") throw new Error(`${where}: missing id`);
    if (!TIER_ORDER.includes(m.tier)) throw new Error(`${where}: tier must be one of ${TIER_ORDER.join(", ")}`);
    if (typeof m.provider !== "string") throw new Error(`${where}: missing provider`);
    if (models[m.id]) throw new Error(`${where}: duplicate id ${m.id}`);
    models[m.id] = {
      id: m.id, tier: m.tier, provider: m.provider,
      input: num(m, "input", where), read: num(m, "read", where), write: num(m, "write", where), output: num(m, "output", where),
      ttlSec: num(m, "cache_ttl_sec", where), effortChangeResetsMessages: m.effort_change_resets_messages === true,
    };
  }
  const byTier = {} as Record<Tier, string>;
  for (const t of TIER_ORDER) {
    const id = y.tiers?.[t];
    if (!models[id]) throw new Error(`${file}: tiers.${t} = "${id}" is not in models`);
    if (models[id].tier !== t) throw new Error(`${file}: tiers.${t} points at a ${models[id].tier} model`);
    byTier[t] = id;
  }
  const providers: ProviderDef[] = (y.providers ?? []).map((p: any, i: number) => {
    for (const k of ["name", "base_url", "api_key_env", "api"])
      if (typeof p?.[k] !== "string") throw new Error(`${file}: providers[${i}].${k} missing`);
    return p as ProviderDef;
  });
  return { file, models, byTier, providers };
}

export const POOL = loadPool(process.env.ROUTER_MODELS ?? fileURLToPath(new URL("../../models.yaml", import.meta.url)));
export const MODELS = POOL.models;
export const BY_TIER = POOL.byTier;

export const info = (id: string): ModelInfo => {
  const m = MODELS[id];
  if (!m) throw new Error(`unknown model ${id}`);
  return m;
};
