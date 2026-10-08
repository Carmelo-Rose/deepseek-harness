#!/usr/bin/env bash
set -euo pipefail

# Run only in a trusted cloud environment's install phase. The installed Node
# directory and shell PATH settings persist after this process exits.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export CI=true

node_version=24.19.0
node_platform=linux
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) node_arch=x64 ;;
  Linux-aarch64) node_arch=arm64 ;;
  *) echo 'cloud-env-setup: requires Linux x64 or arm64' >&2; exit 1 ;;
esac

node_bin=
if command -v node >/dev/null 2>&1 && [[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]]; then
  candidate_bin=$(dirname "$(node -p 'process.execPath')")
  if [[ -f "$candidate_bin/../include/node/node_api.h" ]]; then
    node_bin=$candidate_bin
  fi
fi

if [[ -z "$node_bin" ]]; then
  node_root="$HOME/.local/share/deepseek-harness/node-v${node_version}-${node_platform}-${node_arch}"
  node_bin="$node_root/bin"
  if [[ ! -f "$node_root/include/node/node_api.h" ]]; then
    [[ ! -e "$node_root" ]] || { echo "cloud-env-setup: incomplete Node directory: $node_root" >&2; exit 1; }
    mkdir -p "$(dirname "$node_root")" || { echo 'cloud-env-setup: HOME must be writable during cloud setup' >&2; exit 1; }
    command -v curl >/dev/null 2>&1 || { echo 'cloud-env-setup: curl is required to install Node 24' >&2; exit 1; }
    command -v sha256sum >/dev/null 2>&1 || { echo 'cloud-env-setup: sha256sum is required to verify Node 24' >&2; exit 1; }
    archive="node-v${node_version}-${node_platform}-${node_arch}.tar.xz"
    release_url="https://nodejs.org/dist/v${node_version}"
    download_dir=$(mktemp -d)
    trap 'rm -rf "$download_dir"' EXIT
    echo "cloud-env-setup: downloading official Node ${node_version} and checksum"
    curl --fail --location --show-error --silent "$release_url/SHASUMS256.txt" -o "$download_dir/SHASUMS256.txt"
    curl --fail --location --show-error --silent "$release_url/$archive" -o "$download_dir/$archive"
    expected_sum=$(awk -v name="$archive" '$2 == name { print $1 }' "$download_dir/SHASUMS256.txt")
    [[ -n "$expected_sum" ]] || { echo 'cloud-env-setup: Node archive missing from official checksum list' >&2; exit 1; }
    printf '%s  %s\n' "$expected_sum" "$download_dir/$archive" | sha256sum --check --status
    extracted="$download_dir/node-v${node_version}-${node_platform}-${node_arch}"
    tar -xJf "$download_dir/$archive" -C "$download_dir"
    [[ -f "$extracted/include/node/node_api.h" ]] || { echo 'cloud-env-setup: official Node archive lacks Node-API headers' >&2; exit 1; }
    mv "$extracted" "$node_root"
  fi
fi

mkdir -p "$HOME/.local/bin" || { echo 'cloud-env-setup: HOME must be writable for the pnpm shim' >&2; exit 1; }
path_line="export PATH=\"$node_bin:\$HOME/.local/bin:\$PATH\" # deepseek-harness-cloud-node"
for profile in "$HOME/.profile" "$HOME/.bash_profile" "$HOME/.bashrc"; do
  if ! grep -Fxq "$path_line" "$profile" 2>/dev/null; then
    profile_tmp=$(mktemp)
    printf '%s\n' "$path_line" > "$profile_tmp"
    if [[ -f "$profile" ]]; then
      [[ -r "$profile" ]] || { echo "cloud-env-setup: cannot read shell profile: $profile" >&2; rm "$profile_tmp"; exit 1; }
      while IFS= read -r line || [[ -n "$line" ]]; do
        [[ "$line" == *' # deepseek-harness-cloud-node' ]] && continue
        printf '%s\n' "$line" >> "$profile_tmp"
      done < "$profile" || { echo "cloud-env-setup: cannot read shell profile: $profile" >&2; rm "$profile_tmp"; exit 1; }
    fi
    cat "$profile_tmp" > "$profile" || { echo "cloud-env-setup: cannot write shell profile: $profile" >&2; rm "$profile_tmp"; exit 1; }
    rm "$profile_tmp"
  fi
done
export PATH="$node_bin:$HOME/.local/bin:$PATH"

[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || { echo 'cloud-env-setup: Node 24 is not first on PATH' >&2; exit 1; }
header_path="$(dirname "$(node -p 'process.execPath')")/../include/node/node_api.h"
[[ -f "$header_path" ]] || { echo "cloud-env-setup: missing Node-API header: $header_path" >&2; exit 1; }
command -v corepack >/dev/null 2>&1 || { echo 'cloud-env-setup: Node 24 must provide corepack' >&2; exit 1; }
corepack enable --install-directory "$HOME/.local/bin"

echo "cloud-env-setup: node=$(node --version) path=$(command -v node)"
echo "cloud-env-setup: pnpm=$(pnpm --version) path=$(command -v pnpm)"
echo "cloud-env-setup: node_api.h=$header_path"
echo "cloud-env-setup: CI=$CI (lefthook postinstall skipped)"
pnpm install --frozen-lockfile
echo 'cloud-env-setup: frozen dependency install complete'
