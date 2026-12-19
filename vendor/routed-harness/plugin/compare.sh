#!/usr/bin/env bash
# Runs the same tests against both routers and prints a short summary.
cd "$(dirname "$0")"
for r in naive optimized; do
  out=$(ROUTER=$r node --test --test-reporter=spec "test/*.test.ts" 2>&1)
  echo "== $r: $(echo "$out" | grep -E '^ℹ (pass|fail)' | tr '\n' ' ')"
  echo "$out" | grep -E '✖' | grep -v 'failing tests' | sed 's/^ */   FAIL /' | sort -u
done
