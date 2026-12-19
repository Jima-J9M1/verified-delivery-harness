/**
 * Bridges discovery's output to the policy engine's own, narrower Mold (src/policy/types.ts) —
 * decide() has no use for success/systems, so it only ever sees the subset it actually reads.
 */

import type { Mold } from "../policy/types.js";
import type { DiscoveredMold } from "./types.js";

export function toEngineMold(discovered: DiscoveredMold): Mold {
  return {
    version: discovered.version,
    money: discovered.money,
    policy: discovered.policy,
    windowOverrides: discovered.windowOverrides,
  };
}
