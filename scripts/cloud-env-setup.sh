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
  cache_node="$node_bin/node"
  cache_valid=false
  if [[ -d "$node_root" && ! -L "$node_root" && -f "$cache_node" && -x "$cache_node" && ! -L "$cache_node" && -f "$node_root/include/node/node_api.h" ]]; then
    if [[ "$("$cache_node" -p 'process.versions.node' 2>/dev/null)" == "$node_version" ]]; then cache_valid=true; fi
  fi
  if [[ "$cache_valid" == false ]]; then
    [[ ! -L "$node_root" ]] || { echo "cloud-env-setup: refusing symlink Node cache: $node_root" >&2; exit 1; }
    [[ ! -e "$node_root" || -d "$node_root" ]] || { echo "cloud-env-setup: refusing non-directory Node cache: $node_root" >&2; exit 1; }
    node_parent=$(dirname "$node_root")
    mkdir -p "$node_parent" || { echo 'cloud-env-setup: HOME must be writable during cloud setup' >&2; exit 1; }
    if [[ -d "$node_root" ]]; then
      quarantine=$(mktemp -d "$node_parent/.node-cache-incomplete.XXXXXX")
      mv -T -- "$node_root" "$quarantine/node" || { rmdir "$quarantine"; echo "cloud-env-setup: cannot preserve incomplete Node cache: $node_root" >&2; exit 1; }
      echo "cloud-env-setup: preserved incomplete Node cache at $quarantine/node"
    fi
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
    [[ -x "$extracted/bin/node" && "$("$extracted/bin/node" -p 'process.versions.node')" == "$node_version" ]] || { echo 'cloud-env-setup: official Node archive lacks a usable Node executable' >&2; exit 1; }
    mv -T -- "$extracted" "$node_root"
  fi
fi

mkdir -p "$HOME/.local/bin" || { echo 'cloud-env-setup: HOME must be writable for the pnpm shim' >&2; exit 1; }
path_line="export PATH=\"$node_bin:\$HOME/.local/bin:\$PATH\" # deepseek-harness-cloud-node"
profile_tmp=
profile_error() {
  echo "cloud-env-setup: $1: $profile" >&2
  if [[ -n "$profile_tmp" ]]; then rm -f -- "$profile_tmp"; fi
  exit 1
}
for profile in "$HOME/.profile" "$HOME/.bash_profile" "$HOME/.bashrc"; do
  if ! grep -Fxq "$path_line" "$profile" 2>/dev/null; then
    [[ ! -L "$profile" ]] || profile_error 'refusing to replace symlink shell profile'
    [[ ! -e "$profile" || -f "$profile" ]] || profile_error 'refusing non-file shell profile'
    if [[ -f "$profile" ]]; then
      [[ -r "$profile" ]] || profile_error 'cannot read shell profile'
      [[ -w "$profile" ]] || profile_error 'cannot write shell profile'
      [[ "$(stat -c %u "$profile")" == "$(id -u)" ]] || profile_error 'cannot preserve shell profile owner'
    fi
    profile_tmp=$(mktemp "$HOME/.cloud-node-profile.XXXXXX") || profile_error 'cannot create shell profile temporary file'
    printf '%s\n' "$path_line" > "$profile_tmp" || profile_error 'cannot write shell profile temporary file'
    if [[ -f "$profile" ]]; then
      while IFS= read -r line || [[ -n "$line" ]]; do
        [[ "$line" == *' # deepseek-harness-cloud-node' ]] && continue
        printf '%s\n' "$line" >> "$profile_tmp" || profile_error 'cannot write shell profile temporary file'
      done < "$profile" || profile_error 'cannot read shell profile'
      chmod --reference="$profile" "$profile_tmp" || profile_error 'cannot preserve shell profile mode'
    fi
    mv -T -- "$profile_tmp" "$profile" || profile_error 'cannot replace shell profile'
    profile_tmp=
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
node_record_dir="$HOME/.local/share/deepseek-harness"
mkdir -p "$node_record_dir" || { echo 'cloud-env-setup: HOME must be writable for the Node command record' >&2; exit 1; }
node_record_tmp=$(mktemp "$node_record_dir/.active-node-bin.XXXXXX")
printf '%s\n' "$node_bin" > "$node_record_tmp"
mv -T -- "$node_record_tmp" "$node_record_dir/active-node-bin"
echo 'cloud-env-setup: frozen dependency install complete'
