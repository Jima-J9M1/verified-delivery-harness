import { test } from "node:test";
import assert from "node:assert/strict";

import { fileIssues } from "./fileIssues.js";
import type { IssueHost } from "./issueHost.js";
import type { WatchIssue } from "./watch.js";

function issue(overrides: Partial<WatchIssue> = {}): WatchIssue {
  return {
    signature: "adapter-error:helpDesk.reply:503",
    title: "Repeated helpDesk.reply failures",
    body: "3 failures.",
    evidenceCount: 3,
    ...overrides,
  };
}

function fakeHost(existingIssueNumbers = new Map<string, number>()) {
  const createCalls: Array<{ owner: string; repo: string; title: string; body: string; signature: string }> = [];
  const commentCalls: Array<{ owner: string; repo: string; issueNumber: number; body: string }> = [];
  let nextNumber = 100;

  const host: IssueHost = {
    async findOpenIssueBySignature({ signature }) {
      const number = existingIssueNumbers.get(signature);
      return number === undefined ? null : { number };
    },
    async createIssue(opts) {
      createCalls.push(opts);
      const number = nextNumber++;
      existingIssueNumbers.set(opts.signature, number);
      return { number, url: `https://github.com/o/r/issues/${number}` };
    },
    async addComment(opts) {
      commentCalls.push(opts);
    },
  };

  return { host, createCalls, commentCalls };
}

test("no existing issue for the signature: creates one with the signature marker embedded", async () => {
  const { host, createCalls, commentCalls } = fakeHost();
  await fileIssues([issue()], host, "owner", "repo");

  assert.equal(createCalls.length, 1);
  assert.equal(commentCalls.length, 0);
  assert.equal(createCalls[0]?.signature, "adapter-error:helpDesk.reply:503");
  assert.match(createCalls[0]!.body, /<!-- watch-signature: adapter-error:helpDesk\.reply:503 -->/);
});

test("an issue already open for the signature: adds a comment instead of creating a duplicate", async () => {
  const { host, createCalls, commentCalls } = fakeHost(new Map([["adapter-error:helpDesk.reply:503", 42]]));
  await fileIssues([issue({ evidenceCount: 5 })], host, "owner", "repo");

  assert.equal(createCalls.length, 0);
  assert.equal(commentCalls.length, 1);
  assert.equal(commentCalls[0]?.issueNumber, 42);
  assert.match(commentCalls[0]!.body, /now 5 occurrence/);
});

test("two scans of the same recurring signature never produce two issues", async () => {
  const { host, createCalls } = fakeHost();

  await fileIssues([issue()], host, "owner", "repo");
  await fileIssues([issue({ evidenceCount: 4 })], host, "owner", "repo");

  assert.equal(createCalls.length, 1);
});

test("different signatures in one scan each get their own issue", async () => {
  const { host, createCalls } = fakeHost();
  await fileIssues(
    [issue(), issue({ signature: "budget-trip:halden-trail:v1", title: "Budget trip" })],
    host,
    "owner",
    "repo",
  );
  assert.equal(createCalls.length, 2);
});
