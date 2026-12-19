/**
 * Pure: builds the initial file set for a new product home repo, created at mold v1. No I/O —
 * everything here is unit-testable with plain assertions. Design: architecture.md section 9.
 */

import type { Mold } from "../policy/types.js";
import type { RepoFile } from "./types.js";

export interface ProductHomeLayoutInput {
  productId: string;
  clientName: string;
  mold: Mold;
  createdAt: string; // ISO timestamp, virtual or real time — caller's choice, not this module's
}

export function buildInitialLayout(input: ProductHomeLayoutInput): RepoFile[] {
  const { productId, clientName, mold, createdAt } = input;

  const readme = [
    `# ${clientName} — product home`,
    "",
    `Product id: \`${productId}\`. Created at mold version \`${mold.version}\` on ${createdAt}.`,
    "",
    "This repo is the harness's own home for this product. **Disclosed deviation**: created under",
    "a personal GitHub account rather than a dedicated GitHub App identity — no App was set up in",
    "time for this submission; see CLAIMS.md's known-gaps section (architecture.md section 9's",
    "original intent).",
    "",
    "## Layout",
    "",
    "| Path | What |",
    "|---|---|",
    "| `mold/` | Versioned molds (policy + services + decisions), never patched in place — a",
    "|   | change order adds a new version file, per architecture.md section 2. |",
    "| `conversations/` | Every discovery question asked and answer (or default) received, logged",
    "|   | from day one — required by the code submission. |",
    "| `ledger/` | One append-only JSONL row per stage run (`src/stageLoop/ledger.ts`) and per",
    "|   | gate decision — what `RESULTS.md` reconciles against. |",
    "| `deliveries/` | One record per `deliver` call, the same row the front door's idempotency",
    "|   | store already holds (architecture.md section 7) — not a second, divergent copy. |",
    "",
    "**Deliberately absent: `checks/`.** The examiner's checks live in a separate repo this",
    "product's builder credentials cannot reach (architecture.md section 4) — keeping that out of",
    "this repo is what makes the separation a credential boundary, not just a convention.",
    "",
  ].join("\n");

  // Short on purpose — confirmed live that `pi` (node_modules/@earendil-works/pi-coding-agent's
  // resource-loader.js) auto-loads AGENTS.md from its working directory, so this is real,
  // durable context every stage call gets for free, not a file nobody reads. Added 2026-12-18
  // after comparing this harness against OpenAI's own "harness engineering" write-up, whose
  // central lesson here is to "give [the agent] a map, not a 1,000-page instruction manual" —
  // a short table of contents pointing at mold/{version}.json (the actual rules), not a copy of
  // them. The full runtime contract (package.json "start" script, $PORT, GET /health,
  // POST /decide) is also stated in src/stageLoop/routedHarness/protocol.ts's per-call prompt —
  // this file means that contract survives even if a human, not just the next stage call, is
  // the one reading this repo.
  const agentsMd = [
    "# Agent map",
    "",
    `This repo is one product's build, for client "${clientName}" (product id \`${productId}\`).`,
    "",
    `- \`mold/${mold.version}.json\` — the actual rules to implement. Read this, not this file,`,
    "  for what the product must decide.",
    "- Expose the product as a real, standalone HTTP service, not a library this repo's own",
    "  tests import directly:",
    '  - `package.json` needs a `"start"` script (`npm start`) that starts the server on the',
    "    port in the `$PORT` environment variable.",
    "  - `GET /health` must answer 200 once ready to serve.",
    "  - `POST /decide`, body `{\"mold\": <Mold>, \"facts\": <ReturnRequestFacts>}` (the mold",
    "    file's own shape), must answer with a JSON body that is a Decision — not a wrapper,",
    "    exactly a Decision.",
    "- `README.md` explains this repo's own layout (conversations/, ledger/, deliveries/) and",
    "  what's deliberately absent from it.",
    "",
  ].join("\n");

  return [
    { path: "README.md", content: readme },
    { path: "AGENTS.md", content: agentsMd },
    { path: `mold/${mold.version}.json`, content: `${JSON.stringify(mold, null, 2)}\n` },
    { path: "conversations/.gitkeep", content: "" },
    { path: "ledger/.gitkeep", content: "" },
    { path: "deliveries/.gitkeep", content: "" },
  ];
}
