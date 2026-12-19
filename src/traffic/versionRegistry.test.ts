import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decide } from "../policy/engine.js";
import { haldenTrailV1 } from "../policy/molds/haldenTrail.js";
import { buildFakeServices } from "../services/fakeServices.js";
import { OutstandingStore } from "../ticketing/outstanding.js";
import { VersionRegistry, type DeployedVersion } from "./versionRegistry.js";

function newOutstanding(): { outstanding: OutstandingStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "version-registry-test-"));
  return { outstanding: new OutstandingStore(join(dir, "outstanding.json")), dir };
}

function version(versionId: string, outstanding: OutstandingStore): DeployedVersion {
  return {
    versionId,
    moldVersion: haldenTrailV1.version,
    mold: haldenTrailV1,
    decide,
    services: buildFakeServices(),
    outstanding,
  };
}

test("captureLive returns undefined when nothing has ever been deployed", () => {
  const registry = new VersionRegistry();
  assert.equal(registry.captureLive("halden-trail"), undefined);
});

test("deploy then goLive makes a version capturable; captureLive never requires a prior release", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    assert.equal(registry.captureLive("halden-trail"), undefined, "deployed but not yet live");

    registry.goLive("halden-trail", "v1");
    const handle = registry.captureLive("halden-trail");
    assert.equal(handle?.versionId, "v1");
    handle?.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("goLive throws for a versionId that was never deployed, rather than silently going live on nothing", () => {
  const registry = new VersionRegistry();
  assert.throws(() => registry.goLive("halden-trail", "never-deployed"));
});

test("goLive returns the previous live versionId it replaced", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    registry.deploy("halden-trail", version("v2", outstanding));
    assert.equal(registry.goLive("halden-trail", "v1"), undefined, "first deployment ever: nothing to replace");
    assert.equal(registry.goLive("halden-trail", "v2"), "v1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("zero-drop: an in-flight call against the old version keeps working after the pointer flips, and teardown waits for it", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    registry.goLive("halden-trail", "v1");

    // A call starts and captures v1 while v1 is still live.
    const inFlightOnV1 = registry.captureLive("halden-trail");
    assert.equal(inFlightOnV1?.versionId, "v1");

    // v2 is deployed and the pointer flips mid-flight of the v1 call above — section 6's "brief,
    // deliberate overlap."
    registry.deploy("halden-trail", version("v2", outstanding));
    const previous = registry.goLive("halden-trail", "v2");
    assert.equal(previous, "v1");

    // A new call starting now correctly gets v2, never v1 — the pointer, not timing, decides.
    const newCall = registry.captureLive("halden-trail");
    assert.equal(newCall?.versionId, "v2");
    newCall?.release();

    // Scheduling v1's teardown must NOT remove it yet — inFlightOnV1 hasn't released.
    registry.scheduleTeardown("halden-trail", "v1");
    assert.equal(registry.hasVersion("halden-trail", "v1"), true, "v1 must survive while a call is still in flight");
    assert.equal(registry.inFlightCount("halden-trail", "v1"), 1);

    // Only once the in-flight call against v1 finishes does teardown actually happen.
    inFlightOnV1?.release();
    assert.equal(registry.hasVersion("halden-trail", "v1"), false, "v1 must be torn down once drained");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduleTeardown removes immediately when nothing is in flight", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    registry.deploy("halden-trail", version("v2", outstanding));
    registry.goLive("halden-trail", "v1");
    registry.goLive("halden-trail", "v2");

    registry.scheduleTeardown("halden-trail", "v1");
    assert.equal(registry.hasVersion("halden-trail", "v1"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release() is idempotent: calling it twice never double-decrements or crashes", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    registry.goLive("halden-trail", "v1");

    const handle = registry.captureLive("halden-trail");
    handle?.release();
    handle?.release();
    assert.equal(registry.inFlightCount("halden-trail", "v1"), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("different products never share a live pointer or a version namespace", () => {
  const { outstanding, dir } = newOutstanding();
  try {
    const registry = new VersionRegistry();
    registry.deploy("halden-trail", version("v1", outstanding));
    registry.goLive("halden-trail", "v1");

    assert.equal(registry.captureLive("other-product"), undefined);
    assert.equal(registry.hasVersion("other-product", "v1"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
