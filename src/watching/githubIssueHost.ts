/**
 * The real IssueHost: GitHub's REST API, called directly — same reasoning and same disclosed
 * status as src/productHome/githubAppRepoHost.ts. This has never been called against real
 * GitHub in this environment: no App installation token is available here. fileIssues.test.ts
 * and watch.test.ts prove the logic against a scripted fake IssueHost instead.
 */

import type { IssueHost } from "./issueHost.js";

export interface GithubIssueHostConfig {
  token: string;
  apiBaseUrl?: string;
}

const DEFAULT_API_BASE_URL = "https://api.github.com";
const SIGNATURE_SEARCH_MARKER = (signature: string): string => `watch-signature: ${signature}`;

export function createGithubIssueHost(config: GithubIssueHostConfig): IssueHost {
  const apiBaseUrl = config.apiBaseUrl ?? DEFAULT_API_BASE_URL;

  async function githubRequest(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "verified-delivery-harness",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub API ${method} ${path} failed: ${response.status} ${text.slice(0, 500)}`);
    }
    return response.json();
  }

  return {
    async findOpenIssueBySignature(opts) {
      const query = encodeURIComponent(
        `repo:${opts.owner}/${opts.repo} is:issue is:open "${SIGNATURE_SEARCH_MARKER(opts.signature)}" in:body`,
      );
      const result = (await githubRequest("GET", `/search/issues?q=${query}`)) as { items: { number: number }[] };
      return result.items[0] ? { number: result.items[0].number } : null;
    },

    async createIssue(opts) {
      const created = (await githubRequest("POST", `/repos/${opts.owner}/${opts.repo}/issues`, {
        title: opts.title,
        body: opts.body,
      })) as { number: number; html_url: string };
      return { number: created.number, url: created.html_url };
    },

    async addComment(opts) {
      await githubRequest("POST", `/repos/${opts.owner}/${opts.repo}/issues/${opts.issueNumber}/comments`, {
        body: opts.body,
      });
    },
  } satisfies IssueHost;
}
