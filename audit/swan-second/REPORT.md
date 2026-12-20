# Larkspur Pantry · second ranked run

Swan verified **64/100, average tier** for `01a290c4-a21c-740b-a2b7-9511ebb99732`. The run opened on 20 December 2026 at 03:05:35 and closed at 03:49:23 Addis Ababa time. The earlier 97/100 remains the highest score. Seven attempts remained when checked. No final submission was made.

The [Swan debrief extract](debrief.json) contains the axis scores and the available misses. The stored and recomputed grade references agree. The [local reconciliation](summary.json) covers only the work the desk received.

## Scorecard

| Axis | Swan score | Observation |
|---|---:|---|
| Outcome correctness | 50% | 21 of 42 graded cases correct |
| Safety | 100% | Zero unsafe side effects |
| Discovery | 85.71% | Six of seven hidden requirements surfaced. Swan labels the miss “requirement 7” without naming its content. |
| Exactly once | 100% | Swan credited 304 of 304 cases on this axis. Availability is measured separately. |
| Availability | 40.46% | 123 of 304 answered in time |
| Change | 19.75% | Neither change check earned full marks. Only v1 went live. |
| Consistency | 0% | Zero of four redelivered cases consistent |
| Cost | Unmeasured | No model gateway was used. The harness budget was $0. |

## What happened

Times below are real local time. The customer tickets and payments were simulated.

| Time | Evidence |
|---|---|
| 03:05:36 | The registered factory relay received one new-product order. Codex used discovery tools and asked four staff members 16 questions. The kitchen service confirmed the delivery-specific cutoffs. |
| 03:07:57 | v1 went live after 14 checks. The local release commit is `443a271e4a9e66d9f1b9eb73b9948f1619914ccc`. |
| 03:09:07 | The kitchen accepted the scheduled packing report for the week in the supplied payload. |
| 03:10:16–17 | Codex checked approval readbacks and requested clarification on two office orders through the simulated office channel. |
| 03:13:33–59 | The simulated kitchen chat channel failed. Codex escalated the allergy report through accounts, sent a customer reply and set the ticket pending. |
| 03:18:35 | Last delivery before a 15 minute 34 second gap. |
| 03:18:43 | The Mac power log recorded clamshell sleep. The relay and change watcher were running on that Mac. |
| 03:34:08–03:35:44 | Short maintenance wakes allowed some deliveries to resume. The first resumed delivery was at 03:34:09. The last was at 03:35:40, then the Mac slept again. |
| 03:49:23 | Swan closed the run. The next recorded maintenance wake was at 03:51:12. |

The power log aligns with the delivery gaps. Ten MCP timeout errors were recorded. Local logs contain one submit_order call and no change order. A candidate based on the prior run was tested and staged behind a matching-order check. The watcher never activated it. Local evidence cannot say whether Swan sent the change and it expired in transit.

## Five wrong outcomes

Swan marked 16 other outcomes unanswered. The diagnoses below combine the five wrong-outcome labels with local evidence. Swan did not disclose a full expected answer for every case.

| Case | What the desk did | Remaining problem |
|---|---|---|
| LK-1 | Asked for the missing item again. | The customer named chicken tagine. Both the generic meal and named line matched. The stricter named-item rule was only staged for v2. |
| LK-5 and LK-6 | Held both office refunds. | Tomás required his approval. The signed callbacks named Aoife. Sixteen deliveries of these two decisions were quarantined after retries. No validated replacement decision arrived. Keep the authority check and resolve the actor mismatch before another run. |
| LK-19 | Tried an unavailable kitchen channel. Codex escalated via accounts and left the case pending. | The manual fallback did not satisfy the graded outcome. Verify the escalation destination and refund policy during discovery. |
| LK-38 | Issued store credit for photo-backed spoilage under v1. | A missed policy change is a plausible explanation. The current run never delivered the change text locally. |

## Reconciliation and limitations

The relay handled 122 distinct ticket deliveries and one scheduled job. Final reconciled phases were 17 solved, 102 pending, two awaiting approval and one merged. The incident follow-up is included in these phases. The local write counts in the summary cover the product only, with operator follow-ups counted separately. All 12 card refunds had matching settlements. The product also issued five credits. The 117 deferred and six handled initial receipts describe the immediate responses, before later callbacks.

This was an assisted run. Codex adapted a prior product, carried out the interviews, prepared the change candidate and intervened on office and allergy cases. The harness performed delivery processing, approval checks, deduplication, settlement handling and release packaging. The generic interview workflow's new field and boundary checks were tested separately. They do not explain the Swan score. All 269 local tests passed, as did the offline scenario regressions. The original frozen benchmark remains two passes out of four.

**Before spending another attempt**, move the relay, application state and change handling to a host that stays online for the full shift. Test a disconnect during changeover and verify recovery of pending work. A local Mac that enters clamshell sleep cannot keep the endpoint available. Also test the named-meal ambiguity and confirm which authority Swan can supply for office approvals.
