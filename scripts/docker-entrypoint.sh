#!/bin/sh
set -eu

# A start command that still launches the app directly goes through the
# supervisor instead (the Railway dashboard's start command outranks
# railway.json), so app updates swap in without a container replace.
# LINED_SUPERVISOR=0 keeps the plain app start.
if [ "${LINED_SUPERVISOR:-1}" != "0" ]; then
  if { [ "$#" -ge 2 ] && [ "$1" = "lined" ] && [ "$2" = "run" ]; } ||
     { [ "$#" -ge 2 ] && [ "$1" = "linedx" ] && [ "$2" = "server/index.ts" ]; }; then
    set -- linedx scripts/supervisor.mjs
  fi
fi

# Existing Railway volumes may contain files created by the old root process.
# Prepare only the data volume as root, then drop privileges for the server.
if [ "$(id -u)" = 0 ]; then
  data_dir="${DATA_DIR:-/app/data}"
  mkdir -p "$data_dir"
  chown -R node:node "$data_dir"
  chmod 700 "$data_dir"
  exec gosu node "$@"
fi
exec "$@"
