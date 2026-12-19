/**
 * The honest default WorldClient: no live `world.mcp_url` is reachable in this environment (no
 * registered Sim Hours run). Every call errors immediately rather than fabricating a brief or an
 * answer — same discipline as noRunner.ts/noResolver.ts.
 */

import type { WorldClient } from "./types.js";

function unavailable(method: string): never {
  throw new Error(
    `No world client is wired in (${method}): no live world.mcp_url is reachable in this ` +
      "environment. Refusing to fabricate a world_brief/world_ask response rather than claim " +
      "discovery asked anyone when it didn't.",
  );
}

export const noWorldClient: WorldClient = {
  async getBrief() {
    unavailable("getBrief");
  },
  async ask() {
    unavailable("ask");
  },
};
