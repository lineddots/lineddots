#!/usr/bin/env bash
set -euo pipefail

lined_bin="$1"

prewarm_node() {
  local version="$1"
  local TIMEFORMAT="Node.js ${version}: %3R seconds elapsed"
  printf '\nPreparing Node.js %s\n' "$version"
  time LINED_NODE_VERSION="$version" "$lined_bin" node --version || return "$?"
}

# Development, CI, and the installer all use this pin.
prewarm_node "$(< .node-version)"
prewarm_node lts
prewarm_node latest
while IFS= read -r node_version; do
  prewarm_node "$node_version"
done < crates/lined_cli_snapshots/tests/cli_snapshots/node-versions.txt
