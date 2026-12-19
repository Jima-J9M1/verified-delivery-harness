#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p audit
case "${1:-native}" in
  native)
    npm run build
    run_world() { node "worlds/$1.mjs" --ollama; }
    ;;
  docker)
    docker build --platform linux/amd64 -t workflow10-harness:pair-audit .
    run_world() {
      docker run --rm --platform linux/amd64 \
        -e HARNESS_OLLAMA_HOST=host.docker.internal \
        -e HARNESS_BUILDER_MODEL -e HARNESS_EXAMINER_MODEL \
        -v "$PWD/audit:/app/audit" -v "$PWD/worlds:/app/worlds:ro" \
        workflow10-harness:pair-audit node "worlds/$1.mjs" --ollama
    }
    ;;
  *) echo "Usage: sh adapters/test-ollama.sh [native|docker]" >&2; exit 2 ;;
esac
run_world relay-test
run_world run
