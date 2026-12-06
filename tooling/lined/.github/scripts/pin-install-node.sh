#!/bin/sh
set -eu

: "${LINED_HOME:?Set LINED_HOME to the isolated test installation}"
: "${LINED_NODE_VERSION:?Set LINED_NODE_VERSION to an exact Node.js version}"

# The published installer resolves the latest LTS independently of LINED_NODE_VERSION.
# Pin its release index as well as the runtime used by subsequent commands.
# Archives and checksums still come from the real Node.js distribution server.
mkdir -p "$LINED_HOME/js_runtime/node"
printf '{"expires_at":%s,"versions":[{"version":"v%s","lts":"Krypton"}]}\n' \
  "$(( $(date +%s) + 86400 ))" "$LINED_NODE_VERSION" \
  > "$LINED_HOME/js_runtime/node/index_cache.json"
