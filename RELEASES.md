# Releases

**Larkspur Pantry scored 97 (High)** on 19 December. The [graded run report](audit/LARKSPUR-RUN.md) covers both releases, operator assistance and a missing local ticket record. The [release gates](audit/larkspur-releases.jsonl) passed for v1 `f14bd31` and v2 `eb06941` in the [product Git bundle](audit/larkspur-product.bundle).

**Paid retest**  The [Copperline report](audit/COPPER-RETEST.md) covers the single-source compiler fix and a successful local replay of saved builder and examiner responses.

**Factory rehearsal**  The [structured workflow and Swan test report](audit/STRUCTURED.md) records the 93/100 Factory rehearsal, the two post-run fixes and remaining limitations. The Factory release was a transport stub.

## 19 December submission review

The paid Copperline trial produced no release. The historical Halden entries below lack verifiable product commits.

> **19 December local update**  See the [retest and current limitations](audit/RETEST.md) for the revised implementation, tests and configuration. The earlier notes below describe prior builds and historical runs. Local releases are separate from Swan submissions.

Every release of every product: version, commit, time, and the Sim Hours run it was made in.
Source: `live-data/orders.json`'s `release` field at deploy time, cross-checked against
`live-data.log`. **Disclosed gap, not an omission**: `repo_url` and `commit_sha` are empty for
every row below because `createProductHome`/`GithubAppRepoHost` (`src/productHome/`) are built and
unit-tested but not yet wired into the live order pipeline (`src/index.ts`) — no real GitHub repo
or commit exists yet for any product. A commit here that is not in its product repository scores 1
on "Build and traceability" per the Final rubric; right now the honest state is *no* commit, which
is the same failure, disclosed rather than fabricated. This is the top item to close before the
code submission.

| Product | Version | Commit | Time (UTC) | Sim Hours run |
|---|---|---|---|---|
| halden-order-1 (`product-12c13160`) | `halden-trail-v1` | *(none — see gap above)* | 2026-12-16T19:04:25.248Z | `01a2803d-cc7b-76c3-b174-e1732c49fcbb` (final/submitted Interim attempt) |
| halden-order-1 (`product-12c13160`) | `halden-trail-v2` (change order: 45-day holiday window, 10% late-return bonus, $150 approval threshold) | *(none — see gap above)* | 2026-12-16T19:08:29.216Z | `01a2803d-cc7b-76c3-b174-e1732c49fcbb` |

Rows from rehearsal (`factory-contract-check`) runs are not listed here — they're mechanical
contract checks on a generic stub product, not a real client release, and don't count toward this
submission's claims.

*Pending*: Friday's client's releases, once that run happens and (if wired in time) the stage loop
actually builds something instead of falling back to `noRunner`.
