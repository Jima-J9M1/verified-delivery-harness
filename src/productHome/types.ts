/**
 * Types for creating a product's home repo. Design: solution/architecture.md section 9 — one
 * repo per product, under the harness's own identity (a GitHub App), not a person's account;
 * layout mirrors mold/, conversations/, ledger/, deliveries/; deliberately excludes checks/,
 * which stays in the examiner's separate repo (section 4) so this code can't blur that line.
 */

import type { Mold } from "../policy/types.js";

export interface RepoFile {
  path: string;
  content: string;
}

/**
 * The seam between "build the initial layout" (this module's job, pure) and "actually talk to
 * GitHub as the harness's own identity" (not this module's job — same reasoning as StageRunner
 * and the service adapters). `githubAppRepoHost.ts` is a real implementation against GitHub's
 * REST API; tests use a scripted fake instead.
 */
export interface RepoHost {
  createRepo(opts: {
    owner: string;
    name: string;
    private: boolean;
    description?: string;
  }): Promise<{ url: string }>;
  /** Writes each file as its own commit via the Contents API — simple and robust, at the cost of
   * one commit per file rather than a single atomic initial commit (disclosed in
   * githubAppRepoHost.ts; not worth the Git Data API's added complexity yet). */
  pushFiles(opts: {
    owner: string;
    name: string;
    branch: string;
    message: string;
    files: RepoFile[];
  }): Promise<{ commitShas: string[] }>;
}

export interface ProductHomeResult {
  url: string;
  commitShas: string[];
}
