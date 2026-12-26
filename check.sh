#!/bin/sh
# Runs the self-check of every script that has one (invented data only). Needs Python 3, and Node for the .mjs scripts.
cd "$(dirname "$0")" && export PYTHONDONTWRITEBYTECODE=1 || exit 1
for f in $(grep -l -e '--check' skills/*/scripts/*.py 2>/dev/null); do
  printf '%s: ' "$f"; python3 "$f" --check || exit 1
done
# Node scripts: they need Playwright, from the project given in PLAYWRIGHT_PROJECT (skipped without it).
for f in $(grep -l -e '--check' skills/*/scripts/*.mjs 2>/dev/null); do
  printf '%s: ' "$f"; out=$(node "$f" --check --project "${PLAYWRIGHT_PROJECT:-.}" 2>&1) || { echo "$out"; exit 1; }
  echo "$out" | tail -1
done
