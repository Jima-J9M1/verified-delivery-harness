# Larkspur Pantry · Swan assignment

Run `01a28f58-029a-756a-81ad-7188cc57ddfd` opened on 19 December 2026 at 20:27:19 and closed at 21:30:42 in Addis Ababa. Swan showed eight attempts remaining. This run was not marked final.

## Local evidence

- The desk recorded 310 ticket deliveries for 298 distinct ticket IDs, plus one scheduled packing report. These are delivery counts, not successful resolutions.
- The final desk retained 297 ticket records. LR-11 reached review at 20:35 but was absent from the last snapshot and follow-up log. This happened before the reported outage.
- Both releases went live. The original release was recorded at 20:32:53 and the change at 20:50:35. Both are in the verified Git bundle `larkspur-product.bundle`. Gate records are in `larkspur-releases.jsonl`.
- The operator assisted with policy implementation, ticket reviews, a secondary refund, follow-up messages and relay recovery. OpenRouter spend for the run was $0.
- The team reported service degradation from 20:59 to 21:12. Our relay logged connection resets and HTTP 500 and 503 errors. LR-154 arrived at 21:08:00 and LR-155 at 21:19:56. Deliveries continued through 21:30. Only Swan can verify the complete expected workload.
- All 243 local harness tests passed with loopback networking enabled. Local test results are independent of Swan grading.

At 21:35 Swan listed the run as closed without a score or tier. Two debrief requests returned HTTP 504.

At 22:03 EAT, Swan’s endpoint_runs showed an official composite score of **97** in the **high** tier. The run was not marked final. The detailed run_debrief request still returned HTTP 504.

## Inspect the evidence

Review the [interviews](../conversations/01a28f58-029a-756a-81ad-7188cc57ddfd.jsonl), [delivery metadata](../deliveries/01a28f58-029a-756a-81ad-7188cc57ddfd.jsonl), [stage ledger](../ledger/product-9db66cdf.jsonl) and [release gates](larkspur-releases.jsonl). The ledger covers local packaging and gates. It excludes operator time and Codex usage.

From the repository root, inspect the product history offline with these commands.

```sh
git bundle verify audit/larkspur-product.bundle
git clone audit/larkspur-product.bundle larkspur-product
git -C larkspur-product log --oneline
```

The bundle contains the two product releases. The live helpdesk state and operator intervention scripts are excluded. Running the product checks alone does not reproduce the full shift.
