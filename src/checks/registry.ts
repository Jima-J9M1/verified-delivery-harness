/**
 * Maps a product_id to the one check battery this build actually has written for it. Looked up
 * by src/pipeline/releaseJob.ts before the gate ever runs — a product_id with no entry here has
 * no checks to gate a candidate against, and the release job fails honestly rather than
 * fabricating a pass with nothing behind it.
 *
 * Today this has exactly one entry: Halden Trail's hand-written checks (haldenTrailChecks.ts).
 * A newly submitted order's generated product_id (src/orders.ts) will essentially never equal
 * "halden-trail" — that's the same disclosed gap todo.md already names under "Policy engine":
 * submit_order's accepted order and the halden-trail product deliver actually serves aren't
 * connected. This registry doesn't paper over that; it surfaces it as a specific, honest failure
 * ("no checks registered for product_id X") the first time an order's pipeline reaches the gate.
 */

import type { CheckCase } from "./gate.js";
import { haldenTrailChecks } from "./haldenTrailChecks.js";

export const checksRegistry: Record<string, CheckCase[]> = {
  "halden-trail": haldenTrailChecks,
};
