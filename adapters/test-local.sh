#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p audit
npm run build
swiftc -module-cache-path "${TMPDIR:-/tmp}/workflow10-modules" adapters/local.swift -o audit/local-model
node worlds/run.mjs --model
node worlds/relay-test.mjs --model
