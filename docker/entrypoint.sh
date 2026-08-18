#!/bin/sh
# Container entrypoint.
#
# Applies pending migrations before the web process starts, then hands over with
# `exec` so the application becomes PID 1's direct child and receives signals.
#
# Migrations take a Postgres advisory lock, so several replicas starting at once
# is safe: one applies, the others wait and find nothing to do. Set
# RUN_MIGRATIONS=off when a separate job owns schema changes.
set -eu

if [ "${RUN_MIGRATIONS:-on}" = "on" ]; then
  echo "[entrypoint] applying database migrations"
  node /app/scripts/db/migrate.js
fi

exec "$@"
