#!/usr/bin/env bash
# Preview this repository's docs through bob-cli's documentation gate.
# npm test does not run this script, and this script never calls npm.
set -euo pipefail

CLI_REMOTE='https://github.com/bobs-org/bob-cli'
CLI_BRANCH='master'

usage() {
  cat <<'EOF'
Run bob-cli's documentation gate with this repository as the plugin source.

Usage: scripts/docs-check.sh

bob-cli resolution order:
  1. $BOB_CLI_DIR (never falls through when set)
  2. ../bob-cli relative to this repository
  3. a managed cache clone of https://github.com/bobs-org/bob-cli (master)

User-owned checkouts ($BOB_CLI_DIR and the sibling) are never fetched or reset.
just docs-check runs with BOB_DOCS_BOB_PLUGINS_DIR set to this repository.
The managed cache clone builds with CARGO_TARGET_DIR and CARGO_BUILD_BUILD_DIR
under the cache root and holds a lock under the cache root across refresh and
build, so concurrent runs serialize instead of racing on one target/docs tree.
EOF
}

if [[ "${1:-}" == '-h' || "${1:-}" == '--help' ]]; then
  usage
  exit 0
fi
if [[ "$#" -ne 0 ]]; then
  printf 'docs-check: unexpected argument %s\n\n' "$1" >&2
  usage >&2
  exit 2
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
plugin_root=$(CDPATH= cd -- "$script_dir/.." && pwd -P)

cache_root="${XDG_CACHE_HOME:-$HOME/.cache}/bob-plugins-docs"
cache_cli="$cache_root/bob-cli"
cache_target="$cache_root/target"
cache_lock="$cache_root/docs-check.lock"

fail() {
  printf 'docs-check: %s\n' "$*" >&2
  exit 2
}

is_bob_cli() {
  local candidate=$1
  [[ -d "$candidate" ]] || return 1
  [[ -f "$candidate/justfile" || -f "$candidate/Justfile" ]] || return 1
  [[ -f "$candidate/tools/docs/pyproject.toml" ]] || return 1
  [[ -f "$candidate/docs/_meta/mounts.yml" ]] || return 1
  return 0
}

describe_invalid() {
  local candidate=$1
  if [[ ! -e "$candidate" ]]; then
    printf 'does not exist'
  elif [[ ! -d "$candidate" ]]; then
    printf 'is not a directory'
  elif [[ ! -f "$candidate/justfile" && ! -f "$candidate/Justfile" ]]; then
    printf 'has no justfile'
  elif [[ ! -f "$candidate/tools/docs/pyproject.toml" ]]; then
    printf 'is missing bob-cli marker tools/docs/pyproject.toml'
  elif [[ ! -f "$candidate/docs/_meta/mounts.yml" ]]; then
    printf 'is missing bob-cli marker docs/_meta/mounts.yml'
  else
    printf 'is not a usable bob-cli checkout'
  fi
}

normalize_remote() {
  local remote=$1
  remote=${remote%/}
  remote=${remote%.git}
  remote=${remote%/}
  printf '%s' "$remote"
}

validate_user_owned() {
  local candidate=$1
  local source=$2
  if ! is_bob_cli "$candidate"; then
    fail "$source $candidate $(describe_invalid "$candidate"); an explicit choice never falls through to other locations"
  fi
}

clone_cache() {
  local dest=$1
  mkdir -p "$(dirname -- "$dest")"
  GIT_TERMINAL_PROMPT=0 git clone --depth 1 --branch "$CLI_BRANCH" "$CLI_REMOTE" "$dest" >&2 ||
    fail "could not clone $CLI_REMOTE branch $CLI_BRANCH into $dest"
}

refresh_cache() {
  local dest=$1
  local origin
  origin=$(GIT_TERMINAL_PROMPT=0 git -C "$dest" remote get-url origin) ||
    fail "could not read origin URL for cached bob-cli clone at $dest"
  if [[ "$(normalize_remote "$origin")" != "$(normalize_remote "$CLI_REMOTE")" ]]; then
    fail "cached bob-cli clone at $dest has unexpected origin $origin (expected $CLI_REMOTE); refusing to fetch or reset it"
  fi
  GIT_TERMINAL_PROMPT=0 git -C "$dest" fetch --depth 1 origin "+refs/heads/${CLI_BRANCH}:refs/remotes/origin/${CLI_BRANCH}" >&2 ||
    fail "could not refresh cached bob-cli clone at $dest"
  local fetched
  fetched=$(GIT_TERMINAL_PROMPT=0 git -C "$dest" rev-parse --verify FETCH_HEAD) ||
    fail "cached bob-cli clone at $dest has no FETCH_HEAD after refresh"
  GIT_TERMINAL_PROMPT=0 git -C "$dest" reset --hard "$fetched" >&2 ||
    fail "could not reset cached bob-cli clone at $dest"
}

# User-owned resolution only. Prints the checkout and returns 0 when
# $BOB_CLI_DIR or the sibling checkout selects a bob-cli tree. Returns 1 when
# neither is present, meaning the caller wants the managed cache clone.
resolve_user_owned() {
  if [[ -n "${BOB_CLI_DIR+x}" ]]; then
    if [[ -z "${BOB_CLI_DIR}" ]]; then
      fail 'BOB_CLI_DIR is set but empty; an explicit override never falls through'
    fi
    validate_user_owned "$BOB_CLI_DIR" '$BOB_CLI_DIR'
    printf '%s\n' "$BOB_CLI_DIR"
    return 0
  fi

  local sibling
  sibling=$(CDPATH= cd -- "$plugin_root/.." && pwd)/bob-cli
  if [[ -e "$sibling" ]]; then
    validate_user_owned "$sibling" 'sibling'
    printf '%s\n' "$sibling"
    return 0
  fi

  return 1
}

run_just_in() {
  local cli_root=$1
  (
    CDPATH= cd -- "$cli_root"
    export BOB_DOCS_BOB_PLUGINS_DIR="$plugin_root"
    just docs-check
  )
}

run_just_in_cache() {
  (
    CDPATH= cd -- "$cache_cli"
    export BOB_DOCS_BOB_PLUGINS_DIR="$plugin_root"
    export CARGO_TARGET_DIR="$cache_target"
    export CARGO_BUILD_BUILD_DIR="$cache_target"
    mkdir -p "$CARGO_TARGET_DIR"
    just docs-check
  )
}

# Refresh (or clone) the managed cache clone and run docs-check inside it.
# Must be called while holding the cache lock.
refresh_and_check_cache() {
  if [[ -e "$cache_cli" ]]; then
    if ! is_bob_cli "$cache_cli"; then
      fail "cached clone $cache_cli $(describe_invalid "$cache_cli")"
    fi
    refresh_cache "$cache_cli"
  else
    clone_cache "$cache_cli"
    if ! is_bob_cli "$cache_cli"; then
      fail "cloned $CLI_REMOTE into $cache_cli but $(describe_invalid "$cache_cli")"
    fi
  fi

  if ! command -v just >/dev/null 2>&1; then
    fail "just is not on PATH; install just to run docs-check in $cache_cli"
  fi

  printf 'docs-check: using bob-cli %s with BOB_DOCS_BOB_PLUGINS_DIR=%s\n' "$cache_cli" "$plugin_root"
  run_just_in_cache
}

run_cached_locked() {
  mkdir -p "$cache_root"
  if command -v flock >/dev/null 2>&1; then
    (
      flock 9
      refresh_and_check_cache
    ) 9>"$cache_lock"
    return $?
  fi

  # Portable fallback for hosts without flock (e.g. macOS): a mkdir lock dir.
  local lockdir="${cache_lock}.d"
  while ! mkdir "$lockdir" 2>/dev/null; do
    sleep 0.2
  done
  local status=0
  refresh_and_check_cache || status=$?
  rmdir "$lockdir" 2>/dev/null || true
  return $status
}

set +e
cli_root=$(resolve_user_owned)
resolve_status=$?
set -e

if [[ $resolve_status -eq 0 ]]; then
  if ! command -v just >/dev/null 2>&1; then
    fail "just is not on PATH; install just to run docs-check in $cli_root"
  fi

  printf 'docs-check: using bob-cli %s with BOB_DOCS_BOB_PLUGINS_DIR=%s\n' "$cli_root" "$plugin_root"

  run_just_in "$cli_root"
  exit $?
elif [[ $resolve_status -ne 1 ]]; then
  # resolve_user_owned already printed the failure (exit 2): an explicit
  # choice never falls through to the cache.
  exit "$resolve_status"
fi

run_cached_locked
