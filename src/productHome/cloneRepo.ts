/**
 * Clones a just-created product home repo to local disk so the real StageRunner
 * (routedHarnessRunner.ts) has a working tree to edit — routedHarnessRunner.ts's own contract
 * requires an already-cloned git repository; this is the piece that creates one for real.
 *
 * Plain `git clone` with the token embedded in the HTTPS URL, not the `gh` CLI, so this works
 * the same whether or not `gh` happens to be installed (the sandbox image, Final 2, won't have
 * it) — only `git` itself is assumed, which is a normal base-image dependency.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CloneRepoOptions {
  /** The repo's https URL, e.g. "https://github.com/owner/name" (as GithubAppRepoHost.createRepo returns). */
  url: string;
  /** A token with at least read access to the repo, embedded as the HTTPS Basic-auth username. */
  token: string;
  destDir: string;
}

export async function cloneRepo(opts: CloneRepoOptions): Promise<void> {
  const authedUrl = opts.url.replace("https://", `https://x-access-token:${opts.token}@`);
  await execFileAsync("git", ["clone", authedUrl, opts.destDir]);
}
