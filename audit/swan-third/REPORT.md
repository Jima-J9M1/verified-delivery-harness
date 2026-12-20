# Third ranked Larkspur Pantry run

Swan verified **95/100, high tier** for `01a29177-818e-72d2-b5c2-cb2a14397fff` on 20 December 2026. It opened at 03:20:58 UTC and closed at 04:02:48 UTC. It was left unmarked for the trainee. [Verified grade extract](debrief.json) · [Release checks](releases.jsonl)

## What the harness did independently

The harness ran [commit 7a8fa61](https://github.com/Jima-J9M1/verified-delivery-harness/commit/7a8fa61c92dee6653c9b86dad561467c45c91ad3) on the local Mac. Before launch, Codex configured the reviewed shift mode with the prior Larkspur v1 and v2 product modules, exact requests, approval roles and a 16-question checklist. The worker asked the team again and checked required terms in six answers. It packaged and tested both modules, handled deliveries, callbacks and clarification requests, and activated the change automatically. Codex started and monitored the run. There were no manual ticket decisions, interview prompts sent by an operator, code edits or release interventions during the shift.

This demonstrates unattended operation for a known client. The product and checklist came from earlier work. It does not demonstrate autonomous generation for a new client. The earlier 97/100 run involved operator assistance.

| UTC time | Event |
|---|---|
| 03:20:58.738 | The worker received the initial order. |
| 03:21:22.567 | [v1](https://github.com/Jima-J9M1/verified-delivery-harness/commit/a9a53e6b6ca0c57f26144e79166d9c42fc20a955) went live. |
| 03:38:40.641 | The change arrived. |
| 03:38:41.887 | [v2](https://github.com/Jima-J9M1/verified-delivery-harness/commit/b71d9386df9a25ed77cbcff789fb9c599a99b4b7) went live 1.246 seconds later. |
| 04:02:48.744 | Swan closed the shift. |

## Results

Swan recorded 312 of 312 on time and exactly once, 12 of 12 consistent replays, both change checks at full marks and zero unsafe side effects. Nine local relay timeouts were logged. All 345 local inbox records were marked complete. The local inbox includes orders and webhooks, so its count differs from graded deliveries.

Swan scored 38 of 42 outcomes correct. LK-1, LK-5, LK-6 and LK-19 had wrong outcomes. The team disclosed six of seven hidden requirements. Swan labelled the missing one requirement 7. Cost was unmeasured. The launcher had no paid model credentials and a zero model budget.

The local test suite passed 272 checks. A separate 40-minute offline rehearsal passed 304 simulated deliveries with a maximum measured response of 105 ms. Those synthetic checks do not contribute to the Swan score.
