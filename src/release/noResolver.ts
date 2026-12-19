/**
 * The honest default CandidateResolver: there is no checkout/build pipeline wired in yet that
 * turns a commit SHA into running code. Errors immediately rather than fabricating a candidate
 * that passes the gate with nothing real behind it — same discipline as noRunner.ts.
 */

import type { CandidateResolver } from "./types.js";

export const noResolver: CandidateResolver = async (candidate) => {
  throw new Error(
    `No checkout/build pipeline is wired in yet to load commit "${candidate.commit}" as ` +
      "running code. Refusing to fabricate a candidate for the gate rather than claim one " +
      "exists when nothing does.",
  );
};
