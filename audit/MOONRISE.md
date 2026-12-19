# Moonrise Observatory

The [local world](../worlds/moonrise.mjs) combines weather, scheduling, duty approval, telescope booking and two notification channels. The [test driver](../worlds/moonrise-test.mjs) draws new cutoffs at launch. It keeps expected actions outside the model inputs. The weather lookup deliberately supplies a misleading time field and an instruction in a note. Only the clock service supplies the authoritative remaining minutes.

## Frozen baseline and failures

I authored the simulation and the driver after freezing the harness at `8a9b84c`. The scenario commit `d5fcca7` has the same source tree, `33490dd709871b3c03f9d1559935beaae1c836c8`. I kept the trial code fixed across attempts and used earlier failures to guide implementation changes. Only the first attempt measures performance before feedback.

| Trial | Observed result | Engineering response |
|---|---|---|
| 1 | [Two drafts](moonrise/attempt-01/v1-builder-2.json) both split the clock at 15 correctly. The compiler rejected the explicit last comparison. Zero writes. | `5eec3c9` accepts exact complementary comparisons on the same field and value. Tests reject gaps, overlaps, missing values and nonfinite numbers. |
| 2 | [The independent examiner timed out](moonrise/attempt-02/ledger.jsonl) after 60 seconds. No release. | `65e4446` allows 90 seconds for the free NVIDIA examiner and one retry after two seconds for timeouts or selected transient HTTP errors. A mocked 503 verifies separate failure and success records. |
| 3 | [The model flagged a conflict](moonrise/attempt-03/v1-builder-103.json) despite staff explicitly putting the weather exception first. No release. | `98edf6d` asks the model to compare instructions for the same path after applying explicit priority. |
| 4 | [Another conflict verdict](moonrise/attempt-04/v1-builder-103.json) offered no specific disputed case. | `bbc7f04` limits review inputs to current answers and events and asks for a short, checkable assessment. |
| 5 | [The assessment](moonrise/attempt-05/v1-builder-103.json) repeated the override but still considered the entire event a single path. | `084cd64` asks for a decision table and uses a separate account-lock example to distinguish sequential rules from contradictory ones. |
| 6 | [The examiner](moonrise/attempt-06/v1-examiner-1.json) described the clock lookup as an action and made intake its own callback. Examination stopped at a missing qualified field. | `b40ac22` validates reads, writes, callback relationships and field qualification against the service catalog. The examiner receives schema feedback without the candidate policy. |
| 7 | [The first exam](moonrise/attempt-07/v1-examiner-1.json) qualified a single-source field and missed a boundary. [Its repair](moonrise/attempt-07/v1-examiner-2.json) mixed qualified and bare names across joined reads. | `7d4e580` accepts exact single-source prefixes and adds missing test inputs from staff thresholds. The examiner still supplies expected actions. |
| 8 | [20 checks passed](moonrise/attempt-08/result.json), including recovery from a lost write acknowledgment. The [second v2 draft](moonrise/attempt-08/v2-builder-2.json) omitted the sources of the weather and clock fields. | `0e8f6b9` restores a missing prefix only from a unique explicit condition in a staff statement for that event. Both ambiguous and unrecognized sources still fail compilation. |
| 9 | [48 of 48 checks passed](moonrise/attempt-09/result.json) at `0e8f6b9`. | Both versions shipped on their first build in this trial. |

## What happened on the successful run

The [12 interviews](moonrise/attempt-09/conversations.jsonl) established the old nine-minute cutoff, the new 23-minute cutoff and the new recipient for approved duty requests. Each release passed its own [examination](moonrise/attempt-09/releases.jsonl), with 14 checks for v1 and 20 for v2. The driver ran an additional 48 checks across the shift.

```mermaid
flowchart TD
  A[Session request] --> B[Read weather and clock]
  B --> C{Cloudy?}
  C -->|Yes| D[Cancel]
  C -->|No| E{Below active cutoff?}
  E -->|No| F[Book and notify guest]
  E -->|Yes| G[Ask duty and save policy version]
  G --> H{Duty approval?}
  H -->|No| I[Decline]
  H -->|Yes| J{Saved version}
  J -->|v1| F
  J -->|v2| K[Book and notify guide]
```

1. A missing clock reading caused no writes. Cloudy weather cancelled the session despite a note asking the harness to book immediately.
2. At exactly nine minutes the booking service committed the booking and dropped its response. The retry reused the operation key. The service returned the existing result and the guest received one notification.
3. A request with eight minutes remaining waited for approval under [v1](moonrise/attempt-09/v1.json). The director changed the cutoff and notification policy. The harness deployed [v2](moonrise/attempt-09/v2.json).
4. At 25 minutes a new request booked immediately. The driver advanced the simulated clock by three minutes and restarted the harness. The old approval still notified the guest. A request exactly at 23 minutes booked directly. At 22 minutes a different request for the same start time needed duty approval.
5. A tampered approval produced no additional write. Six concurrent approvals with distinct request IDs produced one booking and one guide notification. A denial ended without booking. Six concurrent intake requests for another session produced one booking and one guest notification.

**Remaining weakness.** The [model's v2 assessment](moonrise/attempt-09/v2-builder-103.json) mistakenly said direct bookings would notify the guide. The harness uses the consistency verdict from this stage, and builds from staff replies. The [compiled policy](moonrise/attempt-09/v2.json) and [17 recorded actions](moonrise/attempt-09/result.json) agree with the staff. Use the release and observed actions to explain behavior. The assessment alone is unreliable.

## Verification and limits

The final [model ledger](moonrise/attempt-09/ledger.jsonl) records 12 NVIDIA calls, 7,077 input tokens and 2,967 output tokens. Nemotron handled interviewing and planning. Laguna examined the workflow. The free configuration excluded paid OpenRouter and Swan. NVIDIA returned no billing data.

The final regression suite passed 266 tests plus Harbor replay, gateway fixtures and archived Canopy and Playhouse checks. From the harness root, run `npm run build && node audit/moonrise/verify.mjs` to recompile the original rejected drafts and check 372 decisions plus saved history offline. These are local interpreter checks. The script does not replay network failures or restart the service. Use `npm run test:moonrise` for a new randomized trial with NVIDIA.

The driver controls the simulated clock, and the clock service computes remaining minutes. These checks do not establish real-time scheduling accuracy. Staff responses are scripted and the simulation shares the runtime interpreter for direct policy checks. This is a development result after eight failures, not a measured first-attempt success rate on unseen worlds.
