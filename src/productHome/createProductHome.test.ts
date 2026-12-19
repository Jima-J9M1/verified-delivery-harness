import { test } from "node:test";
import assert from "node:assert/strict";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { createProductHome } from "./createProductHome.js";
import type { RepoFile, RepoHost } from "./types.js";

function fakeHost(): RepoHost & { createCalls: unknown[]; pushCalls: unknown[] } {
  const createCalls: unknown[] = [];
  const pushCalls: unknown[] = [];
  return {
    createCalls,
    pushCalls,
    async createRepo(opts) {
      createCalls.push(opts);
      return { url: `https://github.example/${opts.owner}/${opts.name}` };
    },
    async pushFiles(opts) {
      pushCalls.push(opts);
      return { commitShas: opts.files.map((_: RepoFile, i: number) => `sha-${i}`) };
    },
  };
}

test("createProductHome creates a private repo under the given owner and pushes the initial layout", async () => {
  const host = fakeHost();
  const result = await createProductHome(host, {
    owner: "halden-trail-harness-app",
    productId: "halden-trail",
    clientName: "Halden Trail",
    mold: haldenTrailV1,
    createdAt: "2026-12-14T00:00:00Z",
  });

  assert.equal(result.url, "https://github.example/halden-trail-harness-app/halden-trail");
  assert.equal(result.commitShas.length, 6); // README + AGENTS.md + mold + 3 .gitkeep files

  assert.equal(host.createCalls.length, 1);
  const createArgs = host.createCalls[0] as { owner: string; name: string; private: boolean; description: string };
  assert.equal(createArgs.owner, "halden-trail-harness-app");
  assert.equal(createArgs.name, "halden-trail");
  assert.equal(createArgs.private, true);
  assert.ok(createArgs.description.includes("Halden Trail"));
  assert.ok(createArgs.description.includes(haldenTrailV1.version));

  assert.equal(host.pushCalls.length, 1);
  const pushArgs = host.pushCalls[0] as { owner: string; name: string; branch: string; files: RepoFile[] };
  assert.equal(pushArgs.owner, "halden-trail-harness-app");
  assert.equal(pushArgs.branch, "main");
  assert.ok(pushArgs.files.some((f) => f.path === "README.md"));
  assert.ok(pushArgs.files.every((f) => !f.path.startsWith("checks/")));
});

test("createProductHome propagates a host failure rather than claiming success", async () => {
  const host: RepoHost = {
    async createRepo() {
      throw new Error("422: name already exists on this account");
    },
    async pushFiles() {
      throw new Error("unreachable");
    },
  };
  await assert.rejects(
    createProductHome(host, {
      owner: "halden-trail-harness-app",
      productId: "halden-trail",
      clientName: "Halden Trail",
      mold: haldenTrailV1,
      createdAt: "2026-12-14T00:00:00Z",
    }),
    /name already exists/,
  );
});
