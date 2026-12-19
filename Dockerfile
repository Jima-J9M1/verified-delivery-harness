# TRP2 Week 2 Final — sandbox OCI image.
#
# Build for the platform Sim Hours requires explicitly — this Dockerfile does not pin it itself:
#   docker buildx build --platform linux/amd64 -t <your-registry-repo>:<tag> .
#
# Runtime contract (brief, "Final 2: the sandbox run"):
#   - entrypoint serves the front door on $PORT (src/index.ts already reads process.env.PORT)
#   - model calls go through SIMHOURS_MODEL_OPENAI_BASE_URL / SIMHOURS_MODEL_ANTHROPIC_BASE_URL /
#     SIMHOURS_MODEL_API_KEY, metered against SIMHOURS_BUDGET_USD (wiring: see
#     configs/models-simhours.yaml and todo.md item 4 — placeholder prices until the sandbox's
#     real catalog is readable)
#   - product repositories are pushed to SIMHOURS_GIT_REMOTE; working files live under
#     SIMHOURS_WORKDIR (mount/propagate this as HARNESS_ROUTED_HARNESS_WORKDIR — see
#     src/stageLoop/routedHarness/wireRunner.ts's header for why that env var, not a hardcoded
#     path, is what the real StageRunner needs to do real work instead of falling back to
#     noRunner)
#   - nothing reaches the internet beyond the world, the model service, the git remote and a
#     package mirror. This image's *own* dependencies are installed at build time (this stage),
#     so this harness's own process makes no package-mirror calls — but a built product's own
#     `npm install` (processCandidateResolver.ts, run once per candidate inside this container)
#     legitimately does, and that's the "package mirror" the brief's own allowlist already
#     covers, not a violation of it.

FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# git is required at runtime, not just build time: cloneRepo.ts (product-home cloning),
# processCandidateResolver.ts (`git checkout <candidate commit>`), and routed-harness's own
# commit-after-implement step all shell out to it. node:22-slim does not include it — confirmed
# live (2026-12-18) by running `which git` inside an unmodified node:22-slim container.
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY configs ./configs
COPY vendor ./vendor

# Not a fixed value — Sim Hours assigns $PORT at run time; documented for readers, not enforced.
EXPOSE 3000

CMD ["node", "dist/index.js"]
