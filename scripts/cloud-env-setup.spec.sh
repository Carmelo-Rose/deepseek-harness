#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
test_root=$(mktemp -d)
trap 'chmod -R u+w "$test_root"; rm -rf "$test_root"' EXIT
stub_dir="$test_root/stubs"
node_root="$test_root/node"
mkdir -p "$stub_dir" "$node_root/bin" "$node_root/include/node"
touch "$node_root/include/node/node_api.h"

cat > "$stub_dir/node" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  -p)
    case "$2" in
      *packageManager*) printf '11.7.0\n' ;;
      *versions.node*) printf '%s\n' "${TEST_NODE_MAJOR:-24}" ;;
      *execPath*) printf '%s\n' "$TEST_NODE_PATH" ;;
      *) exit 2 ;;
    esac ;;
  --version) printf 'v%s.19.0\n' "${TEST_NODE_MAJOR:-24}" ;;
  *) exit 2 ;;
esac
STUB
ln -s "$stub_dir/node" "$node_root/bin/node"

cat > "$stub_dir/uname" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  -s) printf '%s\n' "${TEST_OS:-Linux}" ;;
  -m) printf '%s\n' "${TEST_ARCH:-x86_64}" ;;
  *) exit 2 ;;
esac
STUB

cat > "$stub_dir/corepack" <<'STUB'
#!/usr/bin/env bash
printf 'corepack %s\n' "$*" >> "$TEST_CALLS"
STUB

cat > "$stub_dir/pnpm" <<'STUB'
#!/usr/bin/env bash
printf 'pnpm %s CI=%s node=%s\n' "$*" "${CI:-}" "$(node --version)" >> "$TEST_CALLS"
if [[ "$1" == install && "${TEST_FAIL_INSTALL:-0}" == 1 ]]; then exit 76; fi
if [[ "$1" == --version ]]; then printf '%s\n' "${TEST_PNPM_VERSION:-11.7.0}"; fi
STUB

cat > "$stub_dir/curl" <<'STUB'
#!/usr/bin/env bash
output=
url=
while (( $# )); do
  case "$1" in
    -o) output=$2; shift 2 ;;
    https://*) url=$1; shift ;;
    *) shift ;;
  esac
done
printf 'curl %s\n' "$url" >> "$TEST_CALLS"
case "$url" in
  */SHASUMS256.txt) printf 'badchecksum  node-v24.19.0-linux-%s.tar.xz\n' "$TEST_NODE_ARCH" > "$output" ;;
  *) printf 'offline archive stub\n' > "$output" ;;
esac
STUB

cat > "$stub_dir/sha256sum" <<'STUB'
#!/usr/bin/env bash
printf 'sha256sum %s\n' "$*" >> "$TEST_CALLS"
[[ "${TEST_SHA_OK:-0}" == 1 ]]
STUB

cat > "$stub_dir/tar" <<'STUB'
#!/usr/bin/env bash
while (( $# )); do
  case "$1" in
    -C) destination=$2; shift 2 ;;
    *) shift ;;
  esac
done
root="$destination/node-v24.19.0-linux-$TEST_NODE_ARCH"
mkdir -p "$root/bin" "$root/include/node"
touch "$root/include/node/node_api.h"
cat > "$root/bin/node" <<'NODE'
#!/usr/bin/env bash
case "$1" in
  -p)
    case "$2" in
      *split*) echo 24 ;;
      *versions.node*) echo 24.19.0 ;;
      *execPath*) echo "${BASH_SOURCE[0]}" ;;
    esac ;;
  --version) echo v24.19.0 ;;
esac
NODE
chmod +x "$root/bin/node"
STUB

cat > "$stub_dir/mv" <<'STUB'
#!/usr/bin/env bash
if [[ "${TEST_FAIL_PROFILE_MOVE:-0}" == 1 && "${*: -1}" == "$HOME/.profile" ]]; then exit 74; fi
/bin/mv "$@"
STUB

cat > "$stub_dir/chmod" <<'STUB'
#!/usr/bin/env bash
if [[ "${TEST_FAIL_PROFILE_CHMOD:-0}" == 1 && "$1" == --reference=* ]]; then exit 75; fi
/bin/chmod "$@"
STUB
chmod +x "$stub_dir"/*

run_setup() {
  local name=$1
  shift
  local case_dir="$test_root/$name"
  mkdir -p "$case_dir/home"
  if env HOME="$case_dir/home" PATH="$stub_dir:$PATH" TEST_NODE_PATH="$node_root/bin/node" \
      TEST_CALLS="$case_dir/calls" TEST_NODE_ARCH="${TEST_NODE_ARCH:-x64}" "$@" \
      bash "$repo_root/scripts/cloud-env-setup.sh" > "$case_dir/output" 2>&1; then
    result=0
  else
    result=$?
  fi
}

fail() { echo "cloud-env-setup.spec: $*" >&2; exit 1; }

run_setup reuse
[[ $result == 0 ]] || fail 'existing Node 24 with headers did not complete the stubbed install'
[[ $(<"$test_root/reuse/home/.local/share/deepseek-harness/active-node-bin") == "$node_root/bin" ]] || fail 'completed setup did not record its Node executable'
grep -Fq 'pnpm install --frozen-lockfile CI=true' "$test_root/reuse/calls" || fail 'frozen install did not inherit CI=true'
! grep -Fq 'curl ' "$test_root/reuse/calls" || fail 'existing Node caused a download'
for profile in .profile .bash_profile .bashrc; do
  grep -Fq "$node_root/bin:" "$test_root/reuse/home/$profile" || fail "$profile lacks the Node PATH"
done
printf 'export PATH="/old/node/bin:$PATH" # deepseek-harness-cloud-node\n' > "$test_root/reuse/home/.profile"
run_setup reuse
[[ $result == 0 ]] || fail 'repeated setup did not complete'
grep -Fq "$node_root/bin:" "$test_root/reuse/home/.profile" || fail 'stale Node PATH was not replaced'
[[ $(grep -Fc 'deepseek-harness-cloud-node' "$test_root/reuse/home/.profile") == 1 ]] || fail 'Node PATH was duplicated'

old_bin="$test_root/old-node/bin"
mkdir -p "$old_bin"
printf '#!/usr/bin/env bash\necho v22.14.0\n' > "$old_bin/node"
chmod +x "$old_bin/node"
nonlogin_node=$(env HOME="$test_root/reuse/home" PATH="$old_bin:$stub_dir:$PATH" bash -c 'node --version')
[[ "$nonlogin_node" == v22.14.0 ]] || fail 'non-login shell unexpectedly read the profile or lost the inherited PATH'
profile_node=$(env HOME="$test_root/reuse/home" PATH="$old_bin:$stub_dir:$PATH" bash -c 'source "$HOME/.bash_profile"; node --version')
[[ "$profile_node" == v24.19.0 ]] || fail 'profile did not put Node 24 before the inherited Node 22'

run_wrapper() {
  local name=$1
  shift
  local case_dir="$test_root/$name"
  mkdir -p "$case_dir"
  if env HOME="$test_root/reuse/home" PATH="$old_bin:$stub_dir:$PATH" \
      TEST_NODE_PATH="$node_root/bin/node" TEST_CALLS="$case_dir/calls" "$@" \
      bash "$repo_root/scripts/cloud-node24.sh" "${wrapper_args[@]}" > "$case_dir/output" 2>&1; then
    result=0
  else
    result=$?
  fi
}

wrapper_args=(node --version)
run_wrapper old_path env
[[ $result == 0 && $(<"$test_root/old_path/output") == v24.19.0 ]] || fail 'wrapper did not select Node 24 over inherited Node 22'

wrapper_args=(pnpm run 'test with spaces')
run_wrapper pnpm_command env
[[ $result == 0 ]] || fail 'wrapper did not run pnpm with the selected PATH'
grep -Fq 'pnpm run test with spaces CI=' "$test_root/pnpm_command/calls" || fail 'wrapper did not resolve pnpm'
grep -Fq 'node=v24.19.0' "$test_root/pnpm_command/calls" || fail 'pnpm did not inherit Node 24'

cat > "$stub_dir/argv-capture" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$#" "$1" "$2" > "$TEST_ARGV_OUTPUT"
exit "${TEST_COMMAND_EXIT:-0}"
STUB
chmod +x "$stub_dir/argv-capture"
wrapper_args=(argv-capture 'one two' 'three four')
run_wrapper argv env TEST_ARGV_OUTPUT="$test_root/argv/args" TEST_COMMAND_EXIT=37
[[ $result == 37 ]] || fail 'wrapper did not preserve command exit code'
[[ $(<"$test_root/argv/args") == $'2\none two\nthree four' ]] || fail 'wrapper changed command arguments'

wrapper_args=(bash -c 'kill -TERM $$')
run_wrapper signal env 2>/dev/null
[[ $result == 143 ]] || fail 'wrapper did not preserve command signal status'

wrapper_args=(node --version)
run_wrapper pnpm_mismatch env TEST_PNPM_VERSION=10.0.0
[[ $result != 0 ]] || fail 'wrapper accepted a mismatched pnpm version'
grep -Fq 'does not match packageManager' "$test_root/pnpm_mismatch/output" || fail 'pnpm mismatch diagnostic missing'

record="$test_root/reuse/home/.local/share/deepseek-harness/active-node-bin"
mv "$record" "$record.saved"
run_wrapper no_record env
[[ $result != 0 ]] || fail 'wrapper accepted missing setup record'
grep -Fq 'no completed cloud setup' "$test_root/no_record/output" || fail 'missing setup diagnostic missing'
mv "$record.saved" "$record"

mv "$node_root/bin/node" "$node_root/bin/node.saved"
run_wrapper no_node env
[[ $result != 0 ]] || fail 'wrapper accepted missing Node executable'
grep -Fq 'recorded Node executable is missing' "$test_root/no_node/output" || fail 'missing Node diagnostic missing'
mv "$node_root/bin/node.saved" "$node_root/bin/node"

mv "$node_root/include/node/node_api.h" "$node_root/include/node/node_api.h.saved"
run_wrapper no_headers env
[[ $result != 0 ]] || fail 'wrapper accepted missing Node-API headers'
grep -Fq 'lacks Node-API headers' "$test_root/no_headers/output" || fail 'missing header diagnostic missing'
mv "$node_root/include/node/node_api.h.saved" "$node_root/include/node/node_api.h"

run_wrapper wrong_node env TEST_NODE_MAJOR=22
[[ $result != 0 ]] || fail 'wrapper accepted Node 22'
grep -Fq 'not Node 24' "$test_root/wrong_node/output" || fail 'wrong Node diagnostic missing'

run_setup install_failure env TEST_FAIL_INSTALL=1
[[ $result != 0 ]] || fail 'injected dependency install failure succeeded'
[[ ! -e "$test_root/install_failure/home/.local/share/deepseek-harness/active-node-bin" ]] || fail 'failed install published a Node command record'

run_setup unsupported env TEST_ARCH=s390x
[[ $result != 0 ]] || fail 'unsupported architecture succeeded'
grep -Fq 'requires Linux x64 or arm64' "$test_root/unsupported/output" || fail 'unsupported architecture diagnostic missing'
[[ ! -e "$test_root/unsupported/calls" ]] || fail 'unsupported architecture ran install commands'

for arch_case in 'x86_64:x64' 'aarch64:arm64'; do
  machine=${arch_case%%:*}
  archive_arch=${arch_case#*:}
  TEST_NODE_ARCH=$archive_arch run_setup "checksum-$archive_arch" env TEST_NODE_MAJOR=22 TEST_ARCH="$machine"
  case_dir="$test_root/checksum-$archive_arch"
  [[ $result != 0 ]] || fail "$machine accepted an invalid checksum"
  grep -Fq "node-v24.19.0-linux-$archive_arch.tar.xz" "$case_dir/calls" || fail "$machine archive mapping is wrong"
  grep -Fq 'sha256sum --check --status' "$case_dir/calls" || fail "$machine skipped checksum verification"
  ! grep -Fq 'pnpm install' "$case_dir/calls" || fail "$machine installed dependencies after checksum failure"
done

mkdir -p "$test_root/readonly/home"
chmod 555 "$test_root/readonly/home"
run_setup readonly
[[ $result != 0 ]] || fail 'read-only HOME succeeded with existing Node'
grep -Fq 'HOME must be writable for the pnpm shim' "$test_root/readonly/output" || fail 'read-only HOME diagnostic missing'
[[ ! -e "$test_root/readonly/calls" ]] || fail 'read-only HOME ran install commands'

mkdir -p "$test_root/profile/home/.local/bin"
printf 'existing profile\n' > "$test_root/profile/home/.profile"
chmod 444 "$test_root/profile/home/.profile"
run_setup profile
[[ $result != 0 ]] || fail 'read-only shell profile succeeded'
grep -Fq 'cannot write shell profile:' "$test_root/profile/output" || fail 'shell profile diagnostic missing'
[[ ! -e "$test_root/profile/calls" ]] || fail 'read-only profile ran install commands'

mkdir -p "$test_root/stage_failure/home"
printf 'export KEEP=1\n' > "$test_root/stage_failure/home/.profile"
run_setup stage_failure env TEST_FAIL_PROFILE_CHMOD=1
[[ $result != 0 ]] || fail 'injected profile staging failure succeeded'
[[ $(<"$test_root/stage_failure/home/.profile") == 'export KEEP=1' ]] || fail 'failed staging changed original profile content'
[[ $(find "$test_root/stage_failure/home" -maxdepth 1 -name '.cloud-node-profile.*' | wc -l) == 0 ]] || fail 'failed staging left a temporary profile'

for cache_case in empty header_only; do
  cache="$test_root/$cache_case/home/.local/share/deepseek-harness/node-v24.19.0-linux-x64"
  mkdir -p "$cache"
  printf 'user data\n' > "$cache/user-data.txt"
  if [[ "$cache_case" == header_only ]]; then
    mkdir -p "$cache/include/node"
    touch "$cache/include/node/node_api.h"
  fi
  run_setup "$cache_case" env TEST_NODE_MAJOR=22 TEST_SHA_OK=1
  [[ $result == 0 ]] || fail "$cache_case cache did not recover"
  [[ -x "$cache/bin/node" ]] || fail "$cache_case cache lacks a rebuilt Node executable"
  [[ -f "$cache/include/node/node_api.h" ]] || fail "$cache_case cache lacks rebuilt headers"
  find "$(dirname "$cache")" -path '*/node/user-data.txt' -exec grep -Flx 'user data' {} + | grep -q . || fail "$cache_case cache data was not preserved"
  if [[ "$cache_case" == empty ]]; then
    curl_count=$(grep -Fc 'curl ' "$test_root/$cache_case/calls")
    run_setup "$cache_case" env TEST_NODE_MAJOR=22
    [[ $result == 0 ]] || fail 'rebuilt Node cache was not reusable'
    [[ $(grep -Fc 'curl ' "$test_root/$cache_case/calls") == "$curl_count" ]] || fail 'valid rebuilt Node cache caused a download'
  fi
done

mkdir -p "$test_root/symlink_cache/home/.local/share/deepseek-harness" "$test_root/symlink_cache/elsewhere"
printf 'user data\n' > "$test_root/symlink_cache/elsewhere/user-data.txt"
ln -s "$test_root/symlink_cache/elsewhere" "$test_root/symlink_cache/home/.local/share/deepseek-harness/node-v24.19.0-linux-x64"
run_setup symlink_cache env TEST_NODE_MAJOR=22
[[ $result != 0 ]] || fail 'symlink cache was accepted'
[[ -L "$test_root/symlink_cache/home/.local/share/deepseek-harness/node-v24.19.0-linux-x64" ]] || fail 'symlink cache was moved'
[[ $(<"$test_root/symlink_cache/elsewhere/user-data.txt") == 'user data' ]] || fail 'symlink cache target changed'
grep -Fq 'refusing symlink Node cache' "$test_root/symlink_cache/output" || fail 'symlink cache diagnostic missing'

mkdir -p "$test_root/move_failure/home"
printf 'export KEEP=1\n' > "$test_root/move_failure/home/.profile"
run_setup move_failure env TEST_FAIL_PROFILE_MOVE=1
[[ $result != 0 ]] || fail 'injected profile rename failure succeeded'
[[ $(<"$test_root/move_failure/home/.profile") == 'export KEEP=1' ]] || fail 'profile rename failure changed original content'
[[ $(find "$test_root/move_failure/home" -maxdepth 1 -name '.cloud-node-profile.*' | wc -l) == 0 ]] || fail 'failed profile rename left a temporary file'

mkdir -p "$test_root/symlink_profile/home"
printf 'export KEEP=1\n' > "$test_root/symlink_profile/home/target"
ln -s target "$test_root/symlink_profile/home/.profile"
run_setup symlink_profile
[[ $result != 0 ]] || fail 'symlink profile was replaced'
[[ -L "$test_root/symlink_profile/home/.profile" ]] || fail 'symlink profile was lost'
[[ $(<"$test_root/symlink_profile/home/target") == 'export KEEP=1' ]] || fail 'symlink target changed'
grep -Fq 'refusing to replace symlink shell profile' "$test_root/symlink_profile/output" || fail 'symlink profile diagnostic missing'

mkdir -p "$test_root/profile_mode/home"
printf 'export KEEP=1\n' > "$test_root/profile_mode/home/.profile"
chmod 640 "$test_root/profile_mode/home/.profile"
run_setup profile_mode
[[ $result == 0 ]] || fail 'writable profile update failed'
[[ $(stat -c %a "$test_root/profile_mode/home/.profile") == 640 ]] || fail 'profile mode was not preserved'
grep -Fq 'export KEEP=1' "$test_root/profile_mode/home/.profile" || fail 'profile content was not preserved'

echo "cloud-env-setup.spec: inherited non-login Node=$nonlogin_node; sourced profile Node=$profile_node"
echo 'cloud-env-setup.spec: isolated scenarios passed (no real HOME writes or downloads)'
