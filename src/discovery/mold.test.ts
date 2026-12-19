import { test } from "node:test";
import assert from "node:assert/strict";

import { toEngineMold } from "./mold.js";
import type { DiscoveredMold } from "./types.js";

test("toEngineMold extracts exactly what decide() reads, and nothing success/systems-only", () => {
  const discovered: DiscoveredMold = {
    version: "test-client-v1",
    createdAt: "2026-12-15T00:00:00.000Z",
    money: { approvalThresholdCents: 25000, labelFeeCents: 800, capToNetPaid: true },
    policy: {
      returnWindowDays: 30,
      lateWindowEndDays: 60,
      lateReturnBonusPct: 0,
      defectCoverageDays: 365,
      incompleteReturnDeductionPct: 0.15,
      giftCreditOnly: true,
      identificationRequired: true,
      handToPerson: { repeatReturnCountThreshold: 3, repeatReturnWindowDays: 90 },
    },
    windowOverrides: [],
    success: { routineCloseRateTarget: 0.7, alwaysEscalateNote: "Rule R11." },
    systems: { testModeOnly: true, idempotencyKeysRequired: true, retryableServiceErrors: true, approvalEventCanRepeat: true },
  };

  const engineMold = toEngineMold(discovered);
  assert.deepEqual(engineMold, {
    version: "test-client-v1",
    money: discovered.money,
    policy: discovered.policy,
    windowOverrides: [],
  });
  assert.ok(!("success" in engineMold));
  assert.ok(!("systems" in engineMold));
});
