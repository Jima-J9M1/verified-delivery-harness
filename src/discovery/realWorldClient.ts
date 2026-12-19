/**
 * The real WorldClient: calls the real `ask_person` tool on the world's own MCP server at
 * `world.mcp_url` (from submit_order), via factoryWorldCalls.ts's shared connection/retry
 * machinery.
 *
 * CORRECTED mid live-run: `world_brief`/`world_ask` (this file's first version) do not exist —
 * confirmed by a live `tools/list` call; the real tool for asking is `ask_person(persona_id,
 * question)` only.
 *
 * RESOLVED (2026-12-17, ~9h before Friday's scenario opens): `getBrief()` previously returned a
 * hardcoded Halden-Trail-only roster (this file's prior version), disclosed at the time as not
 * generalizing to Friday's unseen client at all. Confirmed live against the free
 * `factory-contract-check` rehearsal world: the `view` tool (viewWorld(), factoryWorldCalls.ts)
 * returns `data.personas` — a real, per-scenario roster ("sam, shop-owner" on that generic
 * world) — which is what the brief's own "world's tools" table describes `world_brief` as
 * returning, just under a different real tool name. getBrief() now calls it for real. The
 * Halden Trail roster below is kept only as a fallback for the one case it's confirmed correct
 * for (this exact roster was confirmed live via ask_person during the real Halden Trail run),
 * in case `view` ever returns no personas for a given world — not because it's still the primary
 * path.
 */

import { askPerson, viewWorld, type WorldCredentials } from "./factoryWorldCalls.js";
import type { WorldBrief, WorldClient } from "./types.js";

const HALDEN_TRAIL_ROSTER: WorldBrief["people"] = [
  { personId: "rosa", role: "Head of customer ops: success, what goes to a person" },
  { personId: "tomas", role: "Finance lead: approvals, limits, fees, repeat refunds" },
  { personId: "ivy", role: "Support team lead: each return rule, reply style" },
  { personId: "sam", role: "IT: systems, errors, approvals, retries" },
];

export function createRealWorldClient(creds: WorldCredentials, requestText = ""): WorldClient {
  return {
    async getBrief(): Promise<WorldBrief> {
      const view = await viewWorld(creds);
      if (view.personas.length > 0) {
        return { requestText: requestText || view.requestText, people: view.personas };
      }
      return { requestText: requestText || view.requestText, people: /halden trail/i.test(requestText + " " + view.requestText) ? HALDEN_TRAIL_ROSTER : [] };
    },

    async ask(personId: string, question: string): Promise<string> {
      return askPerson(creds, personId, question);
    },
  };
}
