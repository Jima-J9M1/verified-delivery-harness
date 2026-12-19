/**
 * Turns WatchIssue[] into real GitHub issues: one per signature, ever — a recurring failure
 * adds a comment to the issue already open for it instead of filing a new one each scan.
 *
 * DISCLOSED LIMITATION: filing always adds a comment when an issue is already open for a
 * signature, even if the evidence count hasn't changed since the last scan — there's no stored
 * "evidence already reported" watermark yet to suppress a no-new-evidence comment. What this
 * guarantees is the thing architecture.md section 10 actually names: never forty duplicate
 * issues for one recurring signature. Not filing a redundant comment on an unchanged scan is a
 * refinement, not the core requirement.
 */

import type { IssueHost } from "./issueHost.js";
import type { WatchIssue } from "./watch.js";

const SIGNATURE_MARKER = (signature: string): string => `<!-- watch-signature: ${signature} -->`;

export async function fileIssues(issues: WatchIssue[], host: IssueHost, owner: string, repo: string): Promise<void> {
  for (const issue of issues) {
    const existing = await host.findOpenIssueBySignature({ owner, repo, signature: issue.signature });
    const bodyWithMarker = `${issue.body}\n\n${SIGNATURE_MARKER(issue.signature)}`;
    if (existing) {
      await host.addComment({
        owner,
        repo,
        issueNumber: existing.number,
        body: `Updated evidence (now ${issue.evidenceCount} occurrence(s)):\n\n${issue.body}`,
      });
    } else {
      await host.createIssue({ owner, repo, title: issue.title, body: bodyWithMarker, signature: issue.signature });
    }
  }
}
