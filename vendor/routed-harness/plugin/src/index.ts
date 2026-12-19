// Pi plugin entry. Connects Pi's events to the router:
//   message_end  -> record usage           tool_execution_end -> record failures, paths, edits
//   turn_end     -> decide, then act        before_provider_request -> check the model really changed (T1), never edit (T9)
// Settings (environment):
//   ROUTER=optimized|naive|off   ROUTER_ENGINE=rules|engine2   ROUTER_TRACE_DIR (default /logs/agent/routed)   ROUTER_PROVIDER (default openrouter)
//   ROUTER_POLICY (default plugin/policy.yaml)   ROUTER_MODELS (default plugin/models.yaml)   ROUTER_EXPECTED_CALLS (default 40)
//   ROUTER_TASK_ID   Overrides for tests: ROUTER_FAILSAFE_MODEL, ROUTER_ALLOWED (comma list), ROUTER_BUDGET
// Tool: subtask (second routing level, see src/subtask/subtask.ts). Registered only when routing is on and policy.subtasks.enabled.
// Commands: /route (receipt)   /route off (pin config A's model)   /route on (resume)
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Decision, Router, State } from "./types.ts";
import { Collector, toEffort } from "./state/collector.ts";
import { TraceWriter } from "./trace/writer.ts";
import { makeOptimized } from "./router/optimized.ts";
import { makeNaive } from "./router/naive.ts";
import { rulesEngine } from "./engines/rules.ts";
import { engine2 } from "./engines/engine2.ts";
import { MODELS, POOL } from "./pricing/prices.ts";
import { POLICY } from "./policy/policy.ts";
import { guard, type GuardConfig } from "./guard/guard.ts";
import { buildReceipt, formatReceipt, listCost, type CallRecord } from "./commands/receipt.ts";
import { explain, type DecisionRecord } from "./commands/explain.ts";
import { planSubtask, runChild, specText, type SubtaskSpec } from "./subtask/subtask.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const textOf = (r: any): string => {
  if (typeof r === "string") return r;
  const c = r?.content;
  if (Array.isArray(c)) return c.map((x: any) => x?.text ?? "").join("\n");
  return JSON.stringify(r ?? "");
};

export default async function routedHarness(pi: ExtensionAPI) {
  const env = process.env;
  const mode = env.ROUTER ?? "optimized";
  const engine = env.ROUTER_ENGINE === "engine2" ? engine2 : rulesEngine;
  const router: Router = mode === "naive" ? makeNaive(engine) : makeOptimized(engine);
  let off = mode === "off";
  const provider = env.ROUTER_PROVIDER ?? "openrouter";
  const failsafe = env.ROUTER_FAILSAFE_MODEL ?? POLICY.failsafeModel;
  const expectedCalls = Number(env.ROUTER_EXPECTED_CALLS ?? 40);
  const traceDir = env.ROUTER_TRACE_DIR ?? "/logs/agent/routed";
  const trace = new TraceWriter(traceDir, { task: env.ROUTER_TASK_ID, router: off ? "off" : router.name, engine: router.engine });
  const guardCfg: GuardConfig = {
    allowed: new Set(env.ROUTER_ALLOWED ? env.ROUTER_ALLOWED.split(",").map((x) => x.trim()).filter(Boolean) : POLICY.allowedModels),
    budget: env.ROUTER_BUDGET !== undefined ? Number(env.ROUTER_BUDGET) : POLICY.budgetPerTask,
    failsafe,
  };
  guardCfg.allowed.add(failsafe);
  const calls: CallRecord[] = [];
  const recent: DecisionRecord[] = []; // the last decisions, for /route
  const acted: string[] = [];   // "action:rule" for every applied decision, for the receipt
  let spent = 0;
  const paidFree = env.ROUTER_PAID === "free"; // free-tier runs: nothing was paid, costs are estimates at list prices
  const receipt = () => buildReceipt(calls, acted, off, failsafe, paidFree);
  // Extra OpenAI-compatible providers from models.yaml (for example NVIDIA). Keys come from the environment only.
  for (const p of POOL.providers) {
    pi.registerProvider(p.name, {
      baseUrl: p.base_url, apiKey: "$" + p.api_key_env, api: p.api as any,
      models: Object.values(MODELS).filter((m) => m.provider === p.name).map((m) => ({
        id: m.id, name: m.id, input: ["text"], reasoning: false, contextWindow: 128_000, maxTokens: 16_384,
        cost: { input: m.input, output: m.output, cacheRead: m.read, cacheWrite: m.write },
      })),
    } as any);
  }
  const c = new Collector();
  let expectModel: string | null = null; // set after a switch; checked at the next request
  let requests = 0;

  pi.on("session_start", async (_e, ctx) => {
    trace.write("session_start", { model: ctx.model?.id, thinking: ctx.thinkingLevel, pool: Object.keys(MODELS),
      policy: { file: POLICY.file, version: POLICY.version }, models_file: POOL.file,
      allowed: [...guardCfg.allowed], budget: guardCfg.budget, failsafe, off });
  });

  pi.on("before_agent_start", async (e: any) => {
    if (e.messageType === "user" && !c.ticket) {
      c.setTicket(e.prompt ?? "");
      trace.write("ticket", { ticket: c.ticket }); // replay needs it: engine 1 reads the ticket text
    }
    c.systemTokens = Math.ceil(String(e.systemPrompt ?? "").length / 4);
  });

  pi.on("message_end", async (e: any) => {
    const m = e.message;
    if (m?.role !== "assistant" || !m.usage) return;
    const u = m.usage;
    const rec: CallRecord = { model: m.model, input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0,
      cacheWrite: u.cacheWrite ?? 0, piCost: u.cost?.total ?? 0 };
    calls.push(rec);
    spent += MODELS[rec.model] ? listCost(rec, MODELS[rec.model]) : rec.piCost;
    c.onAssistant(rec, Date.now());
    trace.write("usage", { call: c.calls, model: m.model, input: u.input, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite,
      output: u.output, cost: u.cost?.total, error: m.errorMessage?.slice(0, 160) });
  });

  // tool_execution_end carries no args, so keep them from the matching start event.
  const pendingArgs = new Map<string, any>();
  pi.on("tool_execution_start", async (e) => { pendingArgs.set(e.toolCallId, e.args); });
  pi.on("tool_execution_end", async (e) => {
    c.onTool(e.toolName, pendingArgs.get(e.toolCallId), e.isError, textOf(e.result));
    pendingArgs.delete(e.toolCallId);
  });

  pi.on("session_compact", async (e) => { c.onCompact(); trace.write("compact", { reason: e.reason }); });

  pi.on("turn_end", async (e, ctx) => {
    c.onTurnEnd();
    if (off || !e.toolResults?.length) return; // routing off, or the agent is finishing: nothing to route
    const cur = ctx.model?.id ?? "";
    const effort = toEffort(ctx.thinkingLevel ?? pi.getThinkingLevel());
    const toolChars = JSON.stringify(e.toolResults).length;
    let d: Decision | null = null, failed: string | null = null, seen: State | null = null, decideMs = 0;
    const t0 = performance.now();
    try {
      if (!MODELS[cur]) throw new Error(`model ${cur} is not in the pool`);
      seen = c.toState(cur, effort, Date.now(), toolChars, expectedCalls);
      d = router.decide(seen);
      decideMs = performance.now() - t0;
    } catch (err) {
      failed = String((err as Error).message ?? err);
    }
    // Fail-safe: if the router cannot decide, go to config A's model (never the cheapest).
    if (!d) d = { action: cur === failsafe ? "stay" : "switch", model: failsafe, effort, rule: "failsafe",
      engine: { tier: "strong", effort, confidence: 0, reason: failed ?? "" } };

    const raw = d;
    d = guard(d, { current: cur, spent }, guardCfg);

    let applied = d.action === "stay";
    if (d.action === "switch") {
      const m = ctx.modelRegistry.find(MODELS[d.model]?.provider ?? provider, d.model);
      applied = m ? await pi.setModel(m) : false;
      if (applied) { c.onSwitch(); expectModel = d.model; }
    } else if (d.action === "effort") {
      pi.setThinkingLevel(d.effort);
      applied = true; c.onEffortRaise();
    }
    trace.write("decision", { decideMs: +decideMs.toFixed(3), call: c.calls, turn: e.turnIndex, from: cur, to: d.model, action: d.action, effort: d.effort,
      rule: d.rule, engine: d.engine, estimate: d.estimate, cacheWarm: d.estimate?.warm,
      // what the router saw BEFORE deciding (a switch resets the counters afterwards)
      seen: seen && { signals: seen.signals, prefixTokens: seen.prefixTokens, newTokens: seen.newTokens,
        secondsSinceLastCall: +seen.secondsSinceLastCall.toFixed(1), compacted: seen.compacted, callsSinceSwitch: seen.callsSinceSwitch,
        failuresSinceEffortRaise: seen.failuresSinceEffortRaise, expectedRemainingCalls: seen.expectedRemainingCalls,
        systemTokens: seen.systemTokens, effort: seen.effort, paths: seen.paths },
      paths: [...c.paths].slice(0, 20), applied, error: failed, spent: +spent.toFixed(6),
      guarded: raw !== d ? { action: raw.action, model: raw.model, rule: raw.rule } : undefined });
    if (applied && d.action !== "stay") acted.push(`${d.action}:${d.rule}`);
    recent.push({ call: c.calls, action: applied ? d.action : "stay", from: cur, to: d.model, rule: d.rule, effort: d.effort,
      engine: d.engine, estimate: d.estimate });
    if (recent.length > 5) recent.shift();
    c.afterDecision();
  });

  // Kill switch and receipt. In --print runs, ROUTER=off does the same as /route off.
  pi.registerCommand("route", {
    description: "Routing: /route explains the latest decisions and shows the receipt, /route off pins config A's model, /route on resumes",
    handler: async (args, ctx) => {
      const a = args.trim();
      if (a === "off") {
        off = true;
        const m = ctx.modelRegistry.find(MODELS[failsafe]?.provider ?? provider, failsafe);
        const ok = m ? await pi.setModel(m) : false;
        if (ok) c.onSwitch();
        trace.write("route_off", { pinned: failsafe, ok });
        ctx.ui.notify(`Routing OFF. Pinned to ${failsafe}${ok ? "" : " (could not set model)"}.`, ok ? "info" : "warning");
      } else if (a === "on") {
        off = false;
        trace.write("route_on", {});
        ctx.ui.notify(`Routing ON (${router.name}, engine ${router.engine}).`, "info");
      } else {
        const last = recent.length ? recent.map(explain).join("\n") : "No routing decisions yet.";
        ctx.ui.notify(`Latest decisions:\n${last}\n\n${formatReceipt(receipt())}`, "info");
      }
    },
  });

  // Receipt at the end of the run, next to the trace, for runs/ and RESULTS.md.
  const saveReceipt = () => {
    const r = receipt();
    trace.write("receipt", r as unknown as Record<string, unknown>);
    try { writeFileSync(join(traceDir, "receipt.json"), JSON.stringify(r, null, 2)); } catch { /* never break the agent */ }
  };
  pi.on("agent_end", async () => saveReceipt());

  // T1: the request after a switch must name the new model. T9: we return nothing, so the payload is never changed.
  pi.on("before_provider_request", (e: any) => {
    requests++;
    const sent = e.payload?.model;
    if (expectModel) {
      trace.write("switch_check", { request: requests, expected: expectModel, sent, ok: sent === expectModel });
      expectModel = null;
    }
  });

  // Second routing level: sub-tasks in a fresh context with a written spec.
  // Last, after every event handler is registered: the import below is the only await in this function.
  if (mode === "off" || !POLICY.subtasks.enabled || env.ROUTER_SUBTASK_DEPTH) return;
  let Type: any;
  try { ({ Type } = await import("typebox")); } catch { trace.write("subtask_unavailable", { reason: "typebox not found" }); return; }
  let subtasks = 0;
  const pluginEntry = fileURLToPath(import.meta.url);
  pi.registerTool({
    name: "subtask",
    label: "Subtask",
    description: "Hand a self-contained piece of work to a fresh agent with its own context. It sees only the spec you write, " +
      "not this conversation, so the spec must say everything it needs. It can read and edit files in the same repository. Returns its final report.",
    promptSnippet: "subtask: hand a self-contained piece of work (with a complete written spec) to a fresh agent",
    promptGuidelines: [
      "Use subtask for work that does not need this conversation's history, for example: write a reproduction test for a described bug, " +
      "find every caller of a function, or check a fix against a list of edge cases. Give subtask a complete spec: goal, files, what is known, what to return.",
    ],
    parameters: Type.Object({
      goal: Type.String({ description: "What the sub-task must achieve, in one or two sentences" }),
      files: Type.Optional(Type.Array(Type.String(), { description: "Files it should read or change" })),
      known: Type.Optional(Type.String({ description: "What you already know that it should not rediscover" })),
      deliver: Type.Optional(Type.String({ description: "What to return (for example: the test file path and its output)" })),
    }),
    async execute(_id: string, params: SubtaskSpec, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
      const n = ++subtasks;
      const cur = ctx.model?.id ?? failsafe;
      const lastCall = calls[calls.length - 1];
      const parentPrefix = lastCall ? lastCall.input + lastCall.cacheRead + lastCall.cacheWrite : 0;
      if (n > POLICY.subtasks.maxPerTask) {
        trace.write("subtask", { n, refused: "policy:subtasks.max_per_task", max: POLICY.subtasks.maxPerTask });
        return { content: [{ type: "text", text: `Refused: the policy allows at most ${POLICY.subtasks.maxPerTask} sub-tasks per task. Do the work here.` }], details: {} };
      }
      const plan = off
        ? { decision: { action: "switch" as const, model: failsafe, effort: "low" as const, rule: "route_off", engine: { tier: "strong" as const, effort: "low" as const, confidence: 1, reason: "routing off" } }, floor: null, specTokens: 0 }
        : planSubtask(params, engine, cur, parentPrefix, spent, guardCfg);
      const model = plan.decision.model;
      const spec = specText(params);
      const r = await runChild({ cwd: ctx.cwd ?? process.cwd(), provider: MODELS[model]?.provider ?? provider, model, spec, pluginEntry,
        traceDir: join(traceDir, "subtasks", String(n)), timeoutSec: POLICY.subtasks.timeoutSec, signal });
      let cost = 0;
      for (const call of r.calls) { calls.push(call); const mi = MODELS[call.model]; if (mi) cost += listCost(call, mi); }
      spent += cost;
      acted.push(`subtask:${plan.decision.rule}`);
      trace.write("subtask", { n, parentModel: cur, parentPrefixTokens: parentPrefix, spec, specTokens: plan.specTokens,
        model, rule: plan.decision.rule, engine: plan.decision.engine, floor: plan.floor, estimate: plan.decision.estimate,
        childCalls: r.calls.length, childUsage: r.calls.reduce((a, x) => ({ input: a.input + x.input, cacheRead: a.cacheRead + x.cacheRead,
          cacheWrite: a.cacheWrite + x.cacheWrite, output: a.output + x.output }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }),
        cost: +cost.toFixed(6), ms: r.ms, ok: r.ok, exitCode: r.exitCode, timedOut: r.timedOut, stderr: r.ok ? undefined : r.stderr.slice(-300) });
      const head = `[subtask ${n} ran on ${model} (${plan.decision.rule}): ${r.calls.length} calls, ${(r.ms / 1000).toFixed(0)} s${r.ok ? "" : r.timedOut ? ", TIMED OUT" : ", FAILED"}]`;
      return { content: [{ type: "text", text: `${head}\n${r.text || "(no report)"}` }], details: { model, rule: plan.decision.rule, ok: r.ok } };
    },
  } as any);
}
