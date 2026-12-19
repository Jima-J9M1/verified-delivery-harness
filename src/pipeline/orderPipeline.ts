import { discoverDeposit } from "../discovery/deposit.js";
import { decide as depositDecision } from "../policy/deposit.js";
import { knownEngineJobPaths, runKnownEngineJob } from "./knownEngineJob.js";
import { ConversationLog } from "../discovery/conversationLog.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
/**
 * The whole background pipeline `submit_order` kicks off for a `new_product` order: discovery,
 * then — only if discovery actually produced a mold — the release job (stage loop through the
 * gate, which itself chains into deployment once the gate passes — see releaseJob.ts/
 * deploymentJob.ts). Composed as separately-tested steps rather than one function, so each
 * stays testable against its own scripted dependencies; this module's own job is just "run the
 * first, and only continue to the next if the previous one really succeeded."
 */

import { discoveryJobPaths, runDiscoveryJob, type WorldClientFactory, type WorldCredentials } from "./discoveryJob.js";
import { toEngineMold } from "../discovery/mold.js";
import { defaultReleaseJobDeps, releaseJobPaths, runReleaseJob, type ChecksRegistry, type ReleaseJobDeps } from "./releaseJob.js";
import { runProductHomeJob, type ProductHomeDeps } from "./productHomeJob.js";
import type { StageRunner } from "../stageLoop/types.js";
import type { CandidateResolver } from "../release/types.js";
import type { OrderStore } from "../orders.js";
import type { Services } from "../services/types.js";
import type { VersionRegistry } from "../traffic/versionRegistry.js";

export async function runOrderPipeline(opts: {
  orderId: string;
  productId: string;
  clientName: string;
  virtualNow: string;
  world: WorldCredentials;
  orders: OrderStore;
  worldClientFactory: WorldClientFactory;
  checksRegistry: ChecksRegistry;
  dataDir: string;
  releaseDeps?: ReleaseJobDeps;
  registry: VersionRegistry;
  buildServicesForProduct: (productId: string) => Services;
  /** When set, a real product home repo is created and cloned before the release job runs, and
   * its StageRunner/CandidateResolver are built against that real workDir instead of
   * releaseDeps's own runner/resolveCandidate (noRunner/noResolver by default) — see
   * productHomeJob.ts, wireRunner.ts's workDirOverride, and processCandidateResolver.ts. */
  productHome?: ProductHomeDeps & {
    buildRunner: (workDir: string) => StageRunner;
    buildResolver: (workDir: string) => CandidateResolver;
  };
}): Promise<void> {
  const {
    orderId,
    productId,
    clientName,
    virtualNow,
    world,
    orders,
    worldClientFactory,
    checksRegistry,
    dataDir,
    registry,
    buildServicesForProduct,
  } = opts;

  const request = orders.get(orderId)?.request_text ?? "";
  if (/\bdeposits?\b/i.test(request) && /\brentals?\b/i.test(request)) {
    try {
      orders.update(orderId,{state:"discovering",stage:"confirm_deposit_terms"});
      const paths = discoveryJobPaths(dataDir,orderId);
      const {mold,missing} = await discoverDeposit(worldClientFactory(world),new ConversationLog(paths.conversationLogPath));
      await mkdir(dirname(paths.moldOutputPath),{recursive:true});
      await writeFile(paths.moldOutputPath,JSON.stringify({...mold,missing},null,2));
      if (missing.length) {
        orders.update(orderId,{state:"failed",stage:"unconfirmed_terms",note:"Missing confirmation for "+missing.join(", ")});
        return;
      }
      await runKnownEngineJob({orderId,productId,world,requestText:request,dataDir,orders,registry,
        engine:{mold,moldVersion:mold.version,decide:depositDecision}, skipDiscovery:true,packageRelease:true,
        paths:knownEngineJobPaths(dataDir,productId),buildServicesForOrder:(_,id)=>buildServicesForProduct(id)});
    } catch (error) {
      orders.update(orderId,{state:"failed",stage:"deposit_build_failed",note:String(error)});
    }
    return;
  }

  const discoveredMold = await runDiscoveryJob({
    orderId,
    world,
    orders,
    worldClientFactory,
    paths: discoveryJobPaths(dataDir, orderId),
  });

  if (!discoveredMold) {
    // Discovery already recorded its own failure onto the order — nothing to build.
    return;
  }

  const mold = toEngineMold(discoveredMold);

  let releaseDeps = opts.releaseDeps;
  if (opts.productHome && checksRegistry[productId]?.length) {
    const workDir = await runProductHomeJob({
      orderId,
      productId,
      clientName,
      mold,
      createdAt: virtualNow,
      orders,
      deps: opts.productHome,
    });
    if (!workDir) {
      // Already recorded onto the order by runProductHomeJob — nothing to build without it.
      return;
    }
    // The same StageRunner instance serves both roles: sequencing analyse/plan/implement/
    // evaluate, and (orchestrate.ts's independentReviewer) running the one extra "review" stage
    // per attempt — createRoutedHarnessRunner already handles any StageName generically, so a
    // second, differently-built instance would be redundant, not more independent (the
    // independence this buys is "not self-graded within the same stage-loop iteration," which
    // holds regardless of whether it's literally the same JS closure).
    const stageRunner = opts.productHome.buildRunner(workDir);
    releaseDeps = {
      ...(opts.releaseDeps ?? defaultReleaseJobDeps),
      runner: stageRunner,
      independentReviewer: stageRunner,
      resolveCandidate: opts.productHome.buildResolver(workDir),
    };
  }

  await runReleaseJob({
    orderId,
    productId,
    mold,
    orders,
    checksRegistry,
    paths: releaseJobPaths(dataDir, productId),
    deps: releaseDeps,
    registry,
    buildServicesForProduct,
    dataDir,
  });
}
