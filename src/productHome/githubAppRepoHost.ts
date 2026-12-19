/**
 * The real RepoHost: GitHub's REST API, called directly with a bearer token.
 *
 * DECIDED (2026-12-17, with ~10h left before Friday's scenario opens): architecture.md section
 * 9's original intent was a GitHub App installation, not a person's account — no App was ever
 * set up (it needs manual registration on github.com). Rather than leave product-home creation
 * unwired through the Final, this is now called with the project owner's own `gh`-authenticated
 * personal access token (`ownerKind: "user"`) — confirmed live this session: creates a real
 * private repo and pushes its initial layout successfully. This is a disclosed deviation from the
 * original design, not a silent one — see CLAIMS.md's known-gaps section and the repo's own
 * generated README (layout.ts). A real GitHub App remains the better long-term answer; this
 * implementation already accepts any bearer token with the right scopes, so swapping to one later
 * needs only a different token/config, not a code change.
 */

import type { RepoHost } from "./types.js";

export interface GithubAppRepoHostConfig {
  /** A GitHub App installation access token (or any token with repo-creation + contents-write
   * scope) — never a person's personal access token; that would put the repo under their
   * identity, the thing this design explicitly avoids. */
  token: string;
  /** Whether `owner` below is an org or the token's own user account — GitHub's repo-creation
   * endpoint differs (`POST /orgs/{owner}/repos` vs `POST /user/repos`), it isn't a single
   * uniform call. */
  ownerKind: "org" | "user";
  apiBaseUrl?: string; // default https://api.github.com
}

const DEFAULT_API_BASE_URL = "https://api.github.com";

// A transient "fetch failed" (DNS/connect hiccup, not a GitHub-side rejection) is a real,
// previously-documented flakiness class in this environment (see README's relay-transport
// section) — confirmed live tonight against api.github.com specifically: the exact same request
// succeeded immediately on a bare retry from a fresh process seconds later. Three attempts with
// backoff, same shape as factoryWorldCalls.ts's withRetry, rather than fail a repo creation on
// one bad DNS lookup.
async function withRetry<T>(fn: () => Promise<T>, attempts = 3, baseDelayMs = 500): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** attempt));
      }
    }
  }
  throw lastError;
}

export function createGithubAppRepoHost(config: GithubAppRepoHostConfig): RepoHost {
  const apiBaseUrl = config.apiBaseUrl ?? DEFAULT_API_BASE_URL;

  async function githubRequest(method: string, path: string, body?: unknown): Promise<unknown> {
    return withRetry(async () => {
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
    });
  }

  return {
    async createRepo(opts) {
      const createPath = config.ownerKind === "org" ? `/orgs/${opts.owner}/repos` : "/user/repos";
      const created = (await githubRequest("POST", createPath, {
        name: opts.name,
        private: opts.private,
        description: opts.description,
        auto_init: false, // we push the real initial layout ourselves — no generated README to clobber
      })) as { html_url: string };
      return { url: created.html_url };
    },

    async pushFiles(opts) {
      const commitShas: string[] = [];
      // One commit per file via the Contents API: simple and robust, at the cost of N commits
      // for N files rather than a single atomic initial commit via the Git Data API (blob/tree/
      // commit) — disclosed simplification, not worth that added complexity yet.
      for (const file of opts.files) {
        const result = (await githubRequest(
          "PUT",
          `/repos/${opts.owner}/${opts.name}/contents/${encodeURIComponent(file.path)}`,
          {
            message: opts.message,
            content: Buffer.from(file.content, "utf8").toString("base64"),
            branch: opts.branch,
          },
        )) as { commit: { sha: string } };
        commitShas.push(result.commit.sha);
      }
      return { commitShas };
    },
  } satisfies RepoHost;
}
