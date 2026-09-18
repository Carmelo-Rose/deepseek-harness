#!/usr/bin/env bash
# Narrow QA repro for ui-image2 出图→挑图→续作 hangs (G1/G2/G3).
# Does not run the monorepo suite. See .agents/qa/ui-image2-generate-pick-continue.zh.md
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"
# Call the local binary directly so a broken postinstall cannot force a workspace reinstall.
exec node "$ROOT/node_modules/vitest/vitest.mjs" run \
  packages/client/ui-image2/tests/qa-repro/generate-pick-continue.hang.client.spec.tsx \
  "$@"
