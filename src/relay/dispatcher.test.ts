import { test } from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildInProcessDispatcher } from "./dispatcher.js";

function buildEchoServer(): McpServer {
  const server = new McpServer({ name: "echo-test", version: "0.0.1" });
  server.registerTool(
    "echo",
    { inputSchema: { text: z.string() } },
    async ({ text }) => ({
      content: [{ type: "text", text }],
      structuredContent: { echoed: text },
    }),
  );
  server.registerTool(
    "fail",
    { inputSchema: {} },
    async () => ({
      content: [{ type: "text", text: "intentional failure" }],
      isError: true,
    }),
  );
  return server;
}

test("dispatching a real tool through the in-process transport returns its structuredContent as output", async () => {
  const dispatch = await buildInProcessDispatcher(buildEchoServer());
  const result = await dispatch("echo", { text: "hello" });
  assert.deepEqual(result, { output: { echoed: "hello" } });
});

test("dispatching a tool that reports isError returns a tool_error, not a thrown exception", async () => {
  const dispatch = await buildInProcessDispatcher(buildEchoServer());
  const result = await dispatch("fail", {});
  assert.equal(result.error?.code, "tool_error");
  assert.match(result.error?.message ?? "", /intentional failure/);
});

test("dispatching an unknown tool name surfaces as an error rather than throwing out of dispatch", async () => {
  const dispatch = await buildInProcessDispatcher(buildEchoServer());
  const result = await dispatch("does_not_exist", {});
  assert.ok(result.error, "expected an error reply for an unknown tool");
});
