#!/bin/bash
set -eu
set +x
cd "$(dirname "$0")/.."
unset SIMHOURS_MODEL_API_KEY OPENROUTER_API_KEY OPENROUTER_PAID_KEY
mkdir -p audit
npm run build
if [[ -f .env ]]; then exec node adapters/free-env.mjs; fi
if [[ -z ${OPENROUTER_FREE_BUILDER_KEY:-} ]]; then
  read -r -s -p "Free builder key (hidden) " OPENROUTER_FREE_BUILDER_KEY
  echo
fi
if [[ -z ${OPENROUTER_FREE_EXAMINER_KEY:-} ]]; then
  read -r -s -p "Free examiner key (hidden) " OPENROUTER_FREE_EXAMINER_KEY
  echo
fi
export OPENROUTER_FREE_BUILDER_KEY OPENROUTER_FREE_EXAMINER_KEY
exec node worlds/run.mjs --openrouter-free
