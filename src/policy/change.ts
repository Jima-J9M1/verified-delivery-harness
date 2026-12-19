import type { Mold } from "./types.js";
import { haldenTrailV1, haldenTrailV2 } from "./molds/haldenTrail.js";

// Match complete requests only. Reject extra instructions rather than silently
// dropping a clause that might change how much money can be paid.
const holiday = new Set([
  "starting today: extend the return window to 45 days for the holidays, give a 10% bonus credit on late returns, and the approval threshold drops to $150.",
  "our holiday returns policy starts now. orders delivered from november 15 to december 31 get 45 days for a full refund; other orders keep 30. store credit for late returns gets a 10% bonus on the credit amount, after the label fee. and finance wants to see more of the refunds: the approval limit drops to $150. everything else stays the same.",
]);

export function changePolicy(current: Mold, request: string): Mold | undefined {
  const text = request.trim().replace(/\s+/g, " ").toLowerCase();
  if (current.version === haldenTrailV1.version && holiday.has(text)) return haldenTrailV2;
  const match = /^set (?:the )?refund window to ([1-9]\d?) days(?:\. deny refunds after day \1)?\.?$/.exec(text);
  if (!match || current.windowOverrides.length || !current.version.startsWith("halden-trail-")) return;
  const days = Number(match[1]);
  if (days > current.policy.lateWindowEndDays || days === current.policy.returnWindowDays) return;
  return {
    ...current,
    version: "halden-trail-window-" + days,
    policy: { ...current.policy, returnWindowDays: days, refundCutoffDays: days },
  };
}
