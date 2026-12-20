/**
 * The real relay connection: an MCP client to Sim Hours' own relay server
 * (https://simhours.10academy.org/api/mcp/relay), authenticated with the swrelay.v1.... bearer
 * token endpoint_register handed back once. Wire shape confirmed live via scripts/relay-probe.mjs
 * (2026-12-15) against the real server's self-described tool schemas, not guessed.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { InboxItem, RelayConnection, ReplyPayload } from "./types.js";

export async function createRealRelayConnection(opts: {
  relayUrl: string;
  relayKey: string;
}): Promise<RelayConnection> {
  const transport = new StreamableHTTPClientTransport(new URL(opts.relayUrl), {
    requestInit: { headers: { Authorization: `Bearer ${opts.relayKey}` } },
  });
  const client = new Client({ name: "sdlc-harness-relay", version: "0.0.1" });
  try {
    await client.connect(transport,{timeout:10_000});
  } catch(error) {
    await client.close().catch(()=>{});
    throw error;
  }

  async function call(name:string,args:Record<string,unknown>){
    const timeout=name==="endpoint_inbox_next" ? Number(args.wait_s)*1000+5000 : 5000;
    const result=await client.callTool({name,arguments:args},undefined,{timeout});
    if(result.isError) throw Error("Relay tool rejected "+name);
    return result;
  }
  return {
    async inboxNext(waitS = 20): Promise<InboxItem | null> {
      const result = await call("endpoint_inbox_next",{wait_s:waitS});
      const item = (result.structuredContent as { item: InboxItem | null } | undefined)?.item;
      return item ?? null;
    },
    async ack(messageId: string): Promise<void> {
      await call("endpoint_inbox_ack",{message_id:messageId});
    },
    async reply(messageId: string, payload: ReplyPayload): Promise<void> {
      await call("endpoint_reply",{message_id:messageId,...payload});
    },
    async close(): Promise<void> {
      await client.close();
    },
  };
}
