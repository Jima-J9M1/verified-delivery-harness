/**
 * Turns a `(tool, args)` relay item into a real Factory-contract tool call, against the exact
 * same McpServer the https transport serves — zero duplicated tool logic, zero divergence
 * between how a tool behaves on https vs relay. Routing a relay item through an in-process MCP
 * client (InMemoryTransport.createLinkedPair) rather than calling the handler functions directly
 * exercises the real MCP request/response path (schema validation, structuredContent shaping)
 * instead of bypassing it.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ReplyPayload, ToolDispatcher } from "./types.js";

export async function buildInProcessDispatcher(server: McpServer): Promise<ToolDispatcher> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "relay-dispatcher", version: "0.0.1" });
  await client.connect(clientTransport);

  return async (tool: string, args: Record<string, unknown>): Promise<ReplyPayload> => {
    const result = await client.callTool({ name: tool, arguments: args });
    if (result.isError) {
      if (process.env.HARNESS_DEBUG_LOG_DISPATCH_ERRORS === "1") {
        console.error(`[dispatcher debug] ${tool} isError, args=${JSON.stringify(args)}, content=${JSON.stringify(result.content)}`);
      }
      const message = Array.isArray(result.content)
        ? result.content
            .filter((c): c is { type: "text"; text: string } => c.type === "text")
            .map((c) => c.text)
            .join(" ")
        : "tool call failed";
      return { error: { code: "tool_error", message: message.slice(0, 500) } };
    }
    return { output: (result.structuredContent as Record<string, unknown>) ?? {} };
  };
}
