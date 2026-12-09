#!/bin/sh
set -eu

# A start command that still launches the app directly goes through the
# supervisor instead: the Railway dashboard's start command outranks
# railway.json, and a plain app start would skip the self-update path.
# LINED_SUPERVISOR=0 keeps the plain app start.
if [ "${LINED_SUPERVISOR:-1}" != "0" ]; then
  case " $* " in
    *" lined run start "*|*" lined run serve "*|*" server/index.ts "*|*" server/index.js "*|\
    *" npm start "*|*" npm run start "*|*" yarn start "*|*" pnpm start "*)
      set -- linedx scripts/supervisor.mjs
      ;;
  esac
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
