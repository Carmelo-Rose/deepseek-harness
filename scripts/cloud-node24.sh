#!/usr/bin/env bash
set -euo pipefail

# Run project commands with the Node installed by cloud-env-setup.sh, even when
# the cloud agent's inherited PATH still selects its own Node executable.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
(( $# )) || { echo 'cloud-node24: usage: bash scripts/cloud-node24.sh <command> [args...]' >&2; exit 2; }

record="$HOME/.local/share/deepseek-harness/active-node-bin"
[[ -f "$record" && ! -L "$record" ]] || { echo 'cloud-node24: no completed cloud setup; run scripts/cloud-env-setup.sh in the trusted install phase' >&2; exit 1; }
IFS= read -r node_bin < "$record" || { echo 'cloud-node24: cannot read the Node command record' >&2; exit 1; }
[[ "$node_bin" == /* && -x "$node_bin/node" ]] || { echo 'cloud-node24: recorded Node executable is missing' >&2; exit 1; }
[[ "$("$node_bin/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null)" == 24 ]] || { echo 'cloud-node24: recorded executable is not Node 24' >&2; exit 1; }
node_executable=$("$node_bin/node" -p 'process.execPath') || { echo 'cloud-node24: cannot inspect the recorded Node executable' >&2; exit 1; }
[[ -f "$(dirname "$node_executable")/../include/node/node_api.h" ]] || { echo 'cloud-node24: recorded Node lacks Node-API headers' >&2; exit 1; }

export PATH="$node_bin:$HOME/.local/bin:$PATH"
command -v pnpm >/dev/null 2>&1 || { echo 'cloud-node24: pnpm is missing; complete cloud setup first' >&2; exit 1; }
expected_pnpm=$("$node_bin/node" -p 'require("./package.json").packageManager.split("@")[1]') || { echo 'cloud-node24: cannot read packageManager from package.json' >&2; exit 1; }
pnpm_version=$(COREPACK_ENABLE_NETWORK=0 pnpm --version) || { echo 'cloud-node24: pnpm is unavailable offline; complete cloud setup first' >&2; exit 1; }
[[ "$pnpm_version" == "$expected_pnpm" ]] || { echo "cloud-node24: pnpm $pnpm_version does not match packageManager pnpm@$expected_pnpm" >&2; exit 1; }

exec "$@"
