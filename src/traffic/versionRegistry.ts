/**
 * The traffic channel's "one record, live_version, swapped atomically" (architecture.md
 * section 6/7) — in-memory because every "version" this harness can actually run is an
 * in-process `Decide` function (resolved from a commit by a CandidateResolver), not a separate
 * OS process; deploying one is registering it here, not starting a container.
 *
 * Three jobs, matching the design doc exactly:
 *   1. deploy() + goLive(): start a candidate (register it) and later flip the pointer — two
 *      separate steps, because section 6 requires a "brief, deliberate overlap" between them
 *      (new version registered and warm, old version still live, zero traffic on the new one
 *      yet) before the flip.
 *   2. captureLive(): section 7 step 1 — "capture a reference to whichever version live_version
 *      names at the moment this call starts, not re-read partway through." The returned
 *      handle's release() is what increments-then-decrements the in-flight count a pointer flip
 *      has to respect.
 *   3. scheduleTeardown(): section 6's teardown rule — only once the pointer has already moved
 *      off a version AND that version's in-flight count is back to zero. If calls are still
 *      running against it, teardown is deferred until the last release() brings the count to 0,
 *      never forced early (forcing it early is exactly how a zero-drop switch becomes dropped).
 */

import type { Decide, Mold } from "../policy/types.js";
import type { Services } from "../services/types.js";
import type { OutstandingStore } from "../ticketing/outstanding.js";

export interface DeployedVersion {
  versionId: string;
  moldVersion: string;
  mold: Mold;
  decide: Decide;
  services: Services;
  outstanding: OutstandingStore;
}

export interface LiveHandle extends DeployedVersion {
  /** Must be called exactly once, when the delivery this handle was captured for has finished
   * (success or failure) — releases this version's in-flight count so a pending teardown of an
   * *older* version it overlapped with can complete. */
  release: () => void;
}

interface VersionEntry extends DeployedVersion {
  inFlightCount: number;
  pendingTeardown: boolean;
}

export class VersionRegistry {
  private versionsByProduct = new Map<string, Map<string, VersionEntry>>();
  private liveVersionIdByProduct = new Map<string, string>();

  private versionsFor(productId: string): Map<string, VersionEntry> {
    let versions = this.versionsByProduct.get(productId);
    if (!versions) {
      versions = new Map();
      this.versionsByProduct.set(productId, versions);
    }
    return versions;
  }

  /** Registers a version. Does not make it live — see goLive(). Deploying a versionId that's
   * already registered replaces its entry (same semantics as a fresh deploy), which only ever
   * happens if a caller reuses a versionId on purpose. */
  deploy(productId: string, version: DeployedVersion): void {
    this.versionsFor(productId).set(version.versionId, { ...version, inFlightCount: 0, pendingTeardown: false });
  }

  hasVersion(productId: string, versionId: string): boolean {
    return this.versionsFor(productId).has(versionId);
  }

  liveVersionId(productId: string): string | undefined {
    return this.liveVersionIdByProduct.get(productId);
  }

  /** Flips the live pointer atomically to a version that must already be deployed. Returns the
   * versionId it replaced, if any, so the caller can hand that to scheduleTeardown — this
   * function never tears anything down itself, since it has no way to know whether the caller
   * even wants to (a product's very first deployment has no previous version to tear down). */
  goLive(productId: string, versionId: string): string | undefined {
    if (!this.hasVersion(productId, versionId)) {
      throw new Error(`goLive: version "${versionId}" for product "${productId}" was never deployed`);
    }
    const previous = this.liveVersionIdByProduct.get(productId);
    this.liveVersionIdByProduct.set(productId, versionId);
    return previous === versionId ? undefined : previous;
  }

  /** Section 7 step 1. Captures the live version and marks it in-flight in the same call — no
   * window between "read which version is live" and "mark it as having a call against it" for
   * a concurrent teardown to land in (Node's single-threaded execution means this is naturally
   * atomic as long as nothing here awaits, and nothing does). */
  captureLive(productId: string): LiveHandle | undefined {
    const liveId = this.liveVersionIdByProduct.get(productId);
    if (!liveId) return undefined;
    const entry = this.versionsFor(productId).get(liveId);
    if (!entry) return undefined;

    entry.inFlightCount += 1;
    let released = false;
    return {
      versionId: entry.versionId,
      moldVersion: entry.moldVersion,
      mold: entry.mold,
      decide: entry.decide,
      services: entry.services,
      outstanding: entry.outstanding,
      release: () => {
        if (released) return; // idempotent — a caller's own bug double-releasing never double-decrements
        released = true;
        entry.inFlightCount -= 1;
        if (entry.pendingTeardown && entry.inFlightCount <= 0) {
          this.versionsFor(productId).delete(entry.versionId);
        }
      },
    };
  }

  /** Section 6's teardown rule. Removes the version now if nothing is in flight against it;
   * otherwise marks it so the last matching release() above removes it instead. Safe to call on
   * a version that's still live (e.g. by mistake) — it simply won't be torn down until some
   * later goLive() moves the pointer off it, since this never un-flips liveVersionId itself; a
   * caller that wants it gone *now* regardless of liveness would have to goLive() elsewhere
   * first, which is the only correct order anyway. */
  scheduleTeardown(productId: string, versionId: string): void {
    const versions = this.versionsFor(productId);
    const entry = versions.get(versionId);
    if (!entry) return;
    if (entry.inFlightCount <= 0) {
      versions.delete(versionId);
    } else {
      entry.pendingTeardown = true;
    }
  }

  /** For tests/watching: whether a given version is still registered (deployed, whether or not
   * it's the live one, and whether or not it's pending teardown). */
  inFlightCount(productId: string, versionId: string): number {
    return this.versionsFor(productId).get(versionId)?.inFlightCount ?? 0;
  }
}
