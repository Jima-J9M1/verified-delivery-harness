import { test } from "node:test";
import assert from "node:assert/strict";
import { runRelayLoop } from "./relayLoop.js";
import type { InboxItem, RelayConnection, ReplyPayload, ToolDispatcher } from "./types.js";

function fakeConnection(items: (InboxItem | null)[]): RelayConnection & {
  acked: string[];
  replied: { messageId: string; payload: ReplyPayload }[];
} {
  const acked: string[] = [];
  const replied: { messageId: string; payload: ReplyPayload }[] = [];
  let i = 0;
  return {
    acked,
    replied,
    async inboxNext() {
      if (i >= items.length) {
        // Stand in for an endless empty poll once the script runs out, so the loop idles
        // instead of looping the same scripted items — the caller aborts to end the test.
        await new Promise(() => {});
      }
      return items[i++];
    },
    async ack(messageId: string) {
      acked.push(messageId);
    },
    async reply(messageId: string, payload: ReplyPayload) {
      replied.push({ messageId, payload });
    },
    async close() {},
  };
}

async function runUntilDrained(connection: ReturnType<typeof fakeConnection>, dispatch: ToolDispatcher, itemCount: number) {
  const controller = new AbortController();
  const loopDone = runRelayLoop(connection, dispatch, { signal: controller.signal });
  while (connection.replied.length < itemCount) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  controller.abort();
  // inboxNext's hung promise means the loop body never notices the abort on its own; this test
  // only needs the scripted items to have been handled, not a clean loop exit.
  void loopDone;
}

test("a 'call' item is dispatched and its output replied", async () => {
  const item: InboxItem = { message_id: "m1", run_id: "r1", kind: "call", tool: "describe", args: {} };
  const connection = fakeConnection([item]);
  const dispatch: ToolDispatcher = async (tool, args) => {
    assert.equal(tool, "describe");
    assert.deepEqual(args, {});
    return { output: { name: "sdlc-harness" } };
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.deepEqual(connection.acked, ["m1"]);
  assert.deepEqual(connection.replied, [{ messageId: "m1", payload: { output: { name: "sdlc-harness" } } }]);
});

test("a 'health' item is dispatched the same way a 'call' item is", async () => {
  const item: InboxItem = { message_id: "m2", run_id: "r1", kind: "health", tool: "describe", args: {} };
  const connection = fakeConnection([item]);
  let dispatched = false;
  const dispatch: ToolDispatcher = async () => {
    dispatched = true;
    return { output: {} };
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.equal(dispatched, true);
});

test("a 'call' item with no tool name replies an error instead of dispatching", async () => {
  const item: InboxItem = { message_id: "m3", run_id: "r1", kind: "call" };
  const connection = fakeConnection([item]);
  let dispatched = false;
  const dispatch: ToolDispatcher = async () => {
    dispatched = true;
    return { output: {} };
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.equal(dispatched, false);
  assert.equal(connection.replied[0]?.payload.error?.code, "missing_tool");
});

test("a 'webhook' item is acked and replied {} without ever reaching dispatch", async () => {
  const item: InboxItem = { message_id: "m4", run_id: "r1", kind: "webhook", type: "order.changed", webhook_id: "w1", body: {} };
  const connection = fakeConnection([item]);
  let dispatched = false;
  const dispatch: ToolDispatcher = async () => {
    dispatched = true;
    return { output: {} };
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.equal(dispatched, false);
  assert.deepEqual(connection.replied, [{ messageId: "m4", payload: { output: {} } }]);
});

test("a 'probe' item is answered 200 without ever reaching dispatch", async () => {
  const item: InboxItem = { message_id: "m5", run_id: "r1", kind: "probe", request: { path: "/health" } };
  const connection = fakeConnection([item]);
  let dispatched = false;
  const dispatch: ToolDispatcher = async () => {
    dispatched = true;
    return { output: {} };
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.equal(dispatched, false);
  assert.deepEqual(connection.replied, [{ messageId: "m5", payload: { output: { status: 200, body: {} } } }]);
});

test("a dispatch that throws replies an internal_error rather than crashing the loop", async () => {
  const item: InboxItem = { message_id: "m6", run_id: "r1", kind: "call", tool: "deliver", args: {} };
  const connection = fakeConnection([item]);
  const dispatch: ToolDispatcher = async () => {
    throw new Error("boom");
  };
  await runUntilDrained(connection, dispatch, 1);
  assert.equal(connection.replied[0]?.payload.error?.code, "internal_error");
  assert.match(connection.replied[0]?.payload.error?.message ?? "", /boom/);
});

test("multiple items are each acked and replied, one bad item does not block the next", async () => {
  const items: InboxItem[] = [
    { message_id: "a", run_id: "r1", kind: "call", tool: "describe", args: {} },
    { message_id: "b", run_id: "r1", kind: "call" }, // missing tool -> error
    { message_id: "c", run_id: "r1", kind: "call", tool: "order_status", args: { order_id: "o1" } },
  ];
  const connection = fakeConnection(items);
  const seenTools: string[] = [];
  const dispatch: ToolDispatcher = async (tool) => {
    seenTools.push(tool);
    return { output: { tool } };
  };
  await runUntilDrained(connection, dispatch, 3);
  assert.deepEqual(connection.acked, ["a", "b", "c"]);
  assert.deepEqual(seenTools, ["describe", "order_status"]);
  assert.equal(connection.replied[1]?.payload.error?.code, "missing_tool");
});

test("inboxNext throwing is swallowed and the loop keeps polling rather than crashing", async () => {
  let calls = 0;
  const connection: RelayConnection = {
    async inboxNext() {
      calls += 1;
      if (calls <= 2) throw new Error("transient network error");
      await new Promise(() => {});
      return null;
    },
    async ack() {},
    async reply() {},
    async close() {},
  };
  const controller = new AbortController();
  const errors: unknown[] = [];
  const loopDone = runRelayLoop(connection, async () => ({ output: {} }), {
    signal: controller.signal,
    onError: (error) => errors.push(error),
  });
  while (calls < 3) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  controller.abort();
  void loopDone;
  assert.equal(errors.length, 2);
});
