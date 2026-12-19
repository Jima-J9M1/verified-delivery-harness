import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProcessCandidateResolver } from "./processCandidateResolver.js";
import type { Mold, ReturnRequestFacts, Decision } from "../policy/types.js";

const MOLD = { version: "v1" } as unknown as Mold;
const FACTS = { ticketDate: "2026-01-01" } as unknown as ReturnRequestFacts;
const DECISION: Decision = {
  action: "refund",
  amountCents: 1234,
  needsApproval: false,
  ruleRefs: ["R1"],
  explanation: "test decision",
};

test("scripted: checks out the exact commit, installs, spawns npm start with $PORT, polls health, then posts /decide", async () => {
  const calls: { runCommand: Array<{ cmd: string; args: string[]; cwd: string }>; spawn: Array<{ cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }>; fetch: Array<{ url: string; init?: RequestInit }> } = {
    runCommand: [],
    spawn: [],
    fetch: [],
  };

  let healthCallCount = 0;
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    const urlStr = String(url);
    calls.fetch.push({ url: urlStr, init });
    if (urlStr.endsWith("/health")) {
      healthCallCount += 1;
      // First poll "not ready yet", second poll succeeds — proves this is really polling, not
      // just trusting the first response.
      if (healthCallCount < 2) {
        return { ok: false, status: 503 } as Response;
      }
      return { ok: true, status: 200 } as Response;
    }
    if (urlStr.endsWith("/decide")) {
      return {
        ok: true,
        status: 200,
        json: async () => DECISION,
      } as unknown as Response;
    }
    throw new Error(`unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  const resolver = createProcessCandidateResolver({
    workDir: "/fake/workdir",
    healthTimeoutMs: 5_000,
    runCommand: async (cmd, args, cwd) => {
      calls.runCommand.push({ cmd, args, cwd });
    },
    spawnProcess: (cmd, args, cwd, env) => {
      calls.spawn.push({ cmd, args, cwd, env });
      // A fake ChildProcess good enough for this resolver's own use (push + kill).
      return { kill: () => {} } as any;
    },
    fetchImpl: fakeFetch,
  });

  const decide = await resolver({ commit: "deadbeef", output: {} }, "product-1");

  assert.deepEqual(calls.runCommand[0], { cmd: "git", args: ["checkout", "deadbeef"], cwd: "/fake/workdir" });
  assert.deepEqual(calls.runCommand[1], { cmd: "npm", args: ["install"], cwd: "/fake/workdir" });
  assert.equal(calls.spawn[0]!.cmd, "npm");
  assert.deepEqual(calls.spawn[0]!.args, ["start"]);
  assert.equal(calls.spawn[0]!.cwd, "/fake/workdir");
  assert.ok(calls.spawn[0]!.env.PORT, "spawned process must get a $PORT");
  assert.equal(healthCallCount, 2, "must poll health, not just check once");

  const decision = await decide(MOLD, FACTS);
  assert.deepEqual(decision, DECISION);

  const decideCall = calls.fetch.find((c) => c.url.endsWith("/decide"))!;
  assert.equal(decideCall.init?.method, "POST");
  assert.deepEqual(JSON.parse(decideCall.init!.body as string), { mold: MOLD, facts: FACTS });
});

test("scripted: a candidate that never becomes healthy is killed and reported, never fabricated as ready", async () => {
  let killed = false;
  const resolver = createProcessCandidateResolver({
    workDir: "/fake/workdir",
    healthTimeoutMs: 50,
    runCommand: async () => {},
    spawnProcess: () => ({ kill: () => { killed = true; } } as any),
    fetchImpl: (async () => ({ ok: false, status: 503 }) as Response) as typeof fetch,
  });

  await assert.rejects(
    () => resolver({ commit: "deadbeef", output: {} }, "product-1"),
    /never answered GET \/health/,
  );
  assert.equal(killed, true, "a never-healthy candidate's process must be killed, not left running");
});

test("scripted: a non-ok /decide response is a real error, never a silently-wrong decision", async () => {
  const resolver = createProcessCandidateResolver({
    workDir: "/fake/workdir",
    runCommand: async () => {},
    spawnProcess: () => ({ kill: () => {} } as any),
    fetchImpl: (async (url: string | URL) => {
      if (String(url).endsWith("/health")) return { ok: true, status: 200 } as Response;
      return { ok: false, status: 500, text: async () => "boom" } as unknown as Response;
    }) as typeof fetch,
  });

  const decide = await resolver({ commit: "deadbeef", output: {} }, "product-1");
  await assert.rejects(async () => decide(MOLD, FACTS), /returned 500/);
});

test("real process: a real tiny HTTP server is actually started and actually answers /health and /decide over the network", async (t) => {
  const workDir = mkdtempSync(join(tmpdir(), "process-resolver-live-"));
  t.after(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  writeFileSync(
    join(workDir, "server.mjs"),
    `
import { createServer } from "node:http";
const port = Number(process.env.PORT);
createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && req.url === "/decide") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const { mold, facts } = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        outcome: "echo",
        receivedMoldVersion: mold.version,
        receivedTicketDate: facts.ticketDate,
      }));
    });
    return;
  }
  res.writeHead(404).end();
}).listen(port);
`,
  );

  const resolver = createProcessCandidateResolver({
    workDir,
    healthTimeoutMs: 10_000,
    // Real git checkout/npm install are out of scope here (this fixture has no .git/package.json
    // — that path is proven by the scripted tests above); this test's job is to prove the real
    // network round-trip (spawn, health poll, decide POST/response parsing) is real.
    runCommand: async () => {},
    spawnProcess: (_cmd, _args, cwd, env) => spawn("node", ["server.mjs"], { cwd, env, stdio: "ignore" }),
  });

  const decide = await resolver({ commit: "irrelevant", output: {} }, "product-live");
  try {
    const decision = (await decide(MOLD, FACTS)) as unknown as {
      outcome: string;
      receivedMoldVersion: string;
      receivedTicketDate: string;
    };
    assert.equal(decision.outcome, "echo");
    assert.equal(decision.receivedMoldVersion, MOLD.version);
    assert.equal(decision.receivedTicketDate, FACTS.ticketDate);
  } finally {
    // This resolver's own process is still untracked by VersionRegistry teardown (disclosed gap
    // in processCandidateResolver.ts) — this test cleans up its own spawned process directly.
    const { trackedProcesses } = await import("./processCandidateResolver.js");
    for (const proc of trackedProcesses.splice(0, trackedProcesses.length)) {
      proc.kill();
    }
  }
});
