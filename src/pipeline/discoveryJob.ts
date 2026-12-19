/**
 * The background job `submit_order` kicks off for a `new_product` order: calls `runDiscovery`
 * against the world named in the order's `world` object, then records the result onto the order
 * record that `order_status` reads (architecture.md section 2, todo.md item 2's last unchecked
 * bullet — "wired into submit_order").
 *
 * Deliberately scoped to `new_product` orders only. A `change` order's mold update is a diff
 * against an existing mold, not a fresh round of all 17 questions — governed by the in-flight
 * decision already made in architecture.md section 8 (change-while-live) and section 4
 * (gate-rejection retries), neither of which this job attempts. `submit_order`'s caller still
 * sees that disclosed honestly rather than this job silently mishandling it.
 *
 * Runs detached from the `submit_order` response (fire-and-forget from the caller's side, via
 * `void` — never awaited inline) so the 10s response deadline is met regardless of how long
 * discovery's up-to-60 world_ask calls take. Every outcome, success or failure, is written back
 * through OrderStore.update so `order_status` never reports stale progress.
 *
 * Returns the assembled DiscoveredMold on success, or null on failure (the failure itself is
 * already recorded on the order by then) — src/pipeline/orderPipeline.ts uses this to decide
 * whether to go on to the release job, rather than re-reading the order record or the mold file
 * back off disk to find out.
 */

import { runDiscovery } from "../discovery/discover.js";
import { ConversationLog } from "../discovery/conversationLog.js";
import type { DiscoveredMold, WorldClient } from "../discovery/types.js";
import type { OrderStore } from "../orders.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface WorldCredentials {
  mcpUrl: string;
  factoryToken: string;
}

export type WorldClientFactory = (credentials: WorldCredentials) => WorldClient;

export interface DiscoveryJobPaths {
  conversationLogPath: string;
  moldOutputPath: string;
}

export function discoveryJobPaths(dataDir: string, orderId: string): DiscoveryJobPaths {
  return {
    conversationLogPath: `${dataDir}/conversations/${orderId}.jsonl`,
    moldOutputPath: `${dataDir}/molds/${orderId}.json`,
  };
}

export async function runDiscoveryJob(opts: {
  orderId: string;
  world: WorldCredentials;
  orders: OrderStore;
  worldClientFactory: WorldClientFactory;
  paths: DiscoveryJobPaths;
  moldVersion?: string;
}): Promise<DiscoveredMold | null> {
  const { orderId, world, orders, worldClientFactory, paths, moldVersion } = opts;

  orders.update(orderId, {
    state: "discovering",
    stage: "asking_world",
    note: "Discovery started: calling world_brief, then world_ask for each mold field.",
  });

  try {
    const worldClient = worldClientFactory(world);
    const conversationLog = new ConversationLog(paths.conversationLogPath);
    const mold = await runDiscovery({
      worldClient,
      conversationLog,
      moldVersion: moldVersion ?? "v1",
    });

    mkdirSync(dirname(paths.moldOutputPath), { recursive: true });
    writeFileSync(paths.moldOutputPath, JSON.stringify(mold, null, 2));

    orders.update(orderId, {
      state: "building",
      stage: "blocked_stage_loop_not_wired",
      note:
        `Discovery complete: mold ${mold.version} assembled (conversation log at ` +
        `${paths.conversationLogPath}, mold at ${paths.moldOutputPath}). The stage loop and ` +
        "checks/gate (architecture.md sections 3-5) aren't wired into this order pipeline yet, " +
        "so the order stays here rather than fabricating a build.",
    });
    return mold;
  } catch (error) {
    orders.update(orderId, {
      state: "failed",
      stage: "discovery_failed",
      note: `Discovery failed: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }
}
