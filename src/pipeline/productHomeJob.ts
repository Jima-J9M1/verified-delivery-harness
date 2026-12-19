/**
 * Creates a product's home repo for real (createProductHome.ts) and clones it locally, so the
 * release job that runs right after has a real workDir to hand the real StageRunner
 * (routedHarnessRunner.ts needs an already-cloned git repository — this is what creates one).
 *
 * Only called from orderPipeline.ts when productHome deps are configured; when they aren't (most
 * tests, and any deployment that hasn't wired a RepoHost), the release job falls back to its
 * existing noRunner behavior exactly as before this job existed.
 */

import type { Mold } from "../policy/types.js";
import type { RepoHost } from "../productHome/types.js";
import { createProductHome } from "../productHome/createProductHome.js";
import type { OrderStore } from "../orders.js";

export interface ProductHomeDeps {
  repoHost: RepoHost;
  owner: string;
  workDirsRoot: string;
  cloneRepo: (opts: { url: string; destDir: string }) => Promise<void>;
}

export async function runProductHomeJob(opts: {
  orderId: string;
  productId: string;
  clientName: string;
  mold: Mold;
  createdAt: string;
  orders: OrderStore;
  deps: ProductHomeDeps;
}): Promise<string | null> {
  const { orderId, productId, clientName, mold, createdAt, orders, deps } = opts;

  orders.update(orderId, {
    state: "building",
    stage: "product_home_creating",
    note: `Creating the product home repo for "${productId}" under ${deps.owner}.`,
  });

  let url: string;
  try {
    const result = await createProductHome(deps.repoHost, {
      owner: deps.owner,
      productId,
      clientName,
      mold,
      createdAt,
    });
    url = result.url;
  } catch (error) {
    orders.update(orderId, {
      state: "failed",
      stage: "product_home_failed",
      note: `Creating the product home repo failed: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }

  const workDir = `${deps.workDirsRoot}/${productId}`;
  try {
    await deps.cloneRepo({ url, destDir: workDir });
  } catch (error) {
    orders.update(orderId, {
      state: "failed",
      stage: "product_home_clone_failed",
      note: `Product home repo ${url} was created but cloning it to ${workDir} failed: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }

  orders.update(orderId, {
    state: "building",
    stage: "product_home_created",
    note: `Product home created at ${url} and cloned to ${workDir}.`,
  });
  return workDir;
}
