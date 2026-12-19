// Sub-task routing: the second routing level.
// The agent calls the `subtask` tool with a written spec. The spec goes to a fresh context (a child Pi),
// so the child starts with a cold cache whatever model it uses: the switch cost is the spec, not the parent's prefix.
// The model is chosen for the spec alone: engine suggestion -> policy floors -> guard (same order as per-call routing).
import { spawn } from "node:child_process";
import type { Decision, Engine, State, Tier } from "../types.ts";
import { BY_TIER, MODELS } from "../pricing/prices.ts";
import { floorFor, maxTier } from "../policy/policy.ts";
import { pathsInText } from "../state/collector.ts";
import { guard, type GuardConfig } from "../guard/guard.ts";
import type { CallRecord } from "../commands/receipt.ts";

export interface SubtaskSpec { goal: string; files?: string[]; known?: string; deliver?: string }

/** The written spec the child receives instead of the parent's history. */
export function specText(s: SubtaskSpec): string {
  return [
    `Goal: ${s.goal}`,
    s.files?.length ? `Files: ${s.files.join(", ")}` : "",
    s.known ? `What is already known: ${s.known}` : "",
    `Return: ${s.deliver ?? "a short report of what you did and found"}`,
    "You are a sub-task of a larger job. Stay inside the goal; do not start other work.",
  ].filter(Boolean).join("\n");
}

const tok = (text: string) => Math.ceil(text.length / 4);

/**
 * Choose the child's model. Pure: no I/O, so tests and replay can call it.
 * parentPrefixTokens/current describe the parent, only to log what keeping the work in the parent would cost per call.
 */
export function planSubtask(spec: SubtaskSpec, engine: Engine, current: string, parentPrefixTokens: number,
                            spent: number, cfg: GuardConfig): { decision: Decision; floor: Tier | null; specTokens: number } {
  const text = specText(spec);
  const specTokens = tok(text);
  const paths = [...new Set([...(spec.files ?? []), ...pathsInText(text)])];
  // A fresh context: no failures yet, no cache. The spec plays the part of the ticket.
  const s: State = {
    model: current, effort: "low", prefixTokens: specTokens, newTokens: 0, secondsSinceLastCall: 0, compacted: true,
    paths, ticket: text, signals: { failedTests: 0, failedCommands: 0, repeatedEdits: 0, cleanCalls: 0 },
    callsSinceSwitch: 0, failuresSinceEffortRaise: null, expectedRemainingCalls: 10,
  };
  const sug = engine.suggest(s);
  const floor = floorFor(paths);
  const tier = floor ? maxTier(sug.tier, floor.tier) : sug.tier;
  const model = BY_TIER[tier];
  const m = MODELS[model], cur = MODELS[current];
  const estimate = {
    // first child call: the spec at the child's uncached input price (the parent's cache cannot be used either way)
    switch: m ? (specTokens * m.input) / 1e6 : 0,
    // one more parent call instead: the parent's prefix at the parent's cache-read price
    stay: cur ? (parentPrefixTokens * cur.read) / 1e6 : 0,
    warm: false,
  };
  const rule = floor && floor.tier !== sug.tier && maxTier(sug.tier, floor.tier) === floor.tier ? `subtask:${floor.rule}` : `subtask:engine_${sug.tier}`;
  const raw: Decision = { action: "switch", model, effort: sug.effort, rule, engine: sug, estimate };
  // guard: allowed models and budget. "current" for a sub-task is the cheapest tier (nothing runs yet),
  // so over budget a sub-task above the cheapest tier is refused by the guard and runs on the cheapest allowed model.
  const g = guard(raw, { current: BY_TIER.cheap, spent }, cfg);
  return { decision: g, floor: floor?.tier ?? null, specTokens };
}

export interface ChildResult { ok: boolean; text: string; calls: CallRecord[]; exitCode: number | null; timedOut: boolean; ms: number; stderr: string }

/** Run a child Pi in JSON print mode. Our plugin is loaded with routing off (it registers the providers and traces usage). */
export function runChild(opts: { cwd: string; provider: string; model: string; spec: string; pluginEntry: string;
                                 traceDir: string; timeoutSec: number; signal?: AbortSignal }): Promise<ChildResult> {
  const t0 = Date.now();
  const script = process.argv[1];
  const cmd = script ? process.execPath : "pi";
  const args = [...(script ? [script] : []), "--mode", "json", "-p", "--no-session", "-e", opts.pluginEntry,
    "--provider", opts.provider, "--model", opts.model, `Task: ${opts.spec}`];
  return new Promise((resolve) => {
    const calls: CallRecord[] = [];
    let last = "", buf = "", stderr = "", timedOut = false, done = false;
    const proc = spawn(cmd, args, {
      cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ROUTER: "off", ROUTER_SUBTASK_DEPTH: "1", ROUTER_TRACE_DIR: opts.traceDir },
    });
    const line = (l: string) => {
      let e: any; try { e = JSON.parse(l); } catch { return; }
      if (e?.type !== "message_end" || e.message?.role !== "assistant") return;
      const u = e.message.usage ?? {};
      calls.push({ model: e.message.model, input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0,
        cacheWrite: u.cacheWrite ?? 0, piCost: u.cost?.total ?? 0 });
      const t = (e.message.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text).join("\n");
      if (t.trim()) last = t;
    };
    proc.stdout.on("data", (d) => { const parts = (buf + d.toString()).split("\n"); buf = parts.pop() ?? ""; parts.forEach(line); });
    proc.stderr.on("data", (d) => { stderr = (stderr + d.toString()).slice(-2000); });
    const kill = () => { if (!done) proc.kill("SIGTERM"); };
    const timer = setTimeout(() => { timedOut = true; kill(); }, opts.timeoutSec * 1000);
    opts.signal?.addEventListener("abort", kill);
    const finish = (code: number | null) => {
      if (done) return; done = true; clearTimeout(timer);
      if (buf) line(buf);
      resolve({ ok: code === 0 && !timedOut, text: last.slice(0, 20_000), calls, exitCode: code, timedOut, ms: Date.now() - t0, stderr });
    };
    proc.on("close", finish);
    proc.on("error", (err) => { stderr += String(err); finish(null); });
  });
}
