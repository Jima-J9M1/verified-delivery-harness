/**
 * The seam between "decide what's worth an issue" (watch.ts, pure) and "actually file it in the
 * product repo's issue tracker" (section 9) — same reasoning as RepoHost in src/productHome/.
 */

export interface IssueHost {
  findOpenIssueBySignature(opts: { owner: string; repo: string; signature: string }): Promise<{ number: number } | null>;
  createIssue(opts: {
    owner: string;
    repo: string;
    title: string;
    body: string;
    signature: string;
  }): Promise<{ number: number; url: string }>;
  addComment(opts: { owner: string; repo: string; issueNumber: number; body: string }): Promise<void>;
}
