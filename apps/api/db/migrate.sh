#!/usr/bin/env bash
# Applies every migration in order, once, each in its own transaction.
# A changed file that was already applied stops the run: write a new migration instead.
# Usage: DATABASE_URL=postgres://... ./migrate.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${DATABASE_URL:?set DATABASE_URL}"
psql_q() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -t -A "$@"; }

psql_q -c "create schema if not exists platform;
           create table if not exists platform.schema_migrations (
             filename text primary key, checksum text not null, applied_at timestamptz not null default now());"

for f in "$here"/migrations/*.sql; do
  name="$(basename "$f")"
  sum="$(sha256sum "$f" | cut -d' ' -f1)"
  applied="$(psql_q -c "select checksum from platform.schema_migrations where filename = '$name'")"
  if [[ -n "$applied" ]]; then
    if [[ "$applied" != "$sum" ]]; then
      echo "STOP: $name was changed after it was applied. Add a new migration instead." >&2
      exit 1
    fi
    continue
  fi
  echo "applying $name"
  psql_q --single-transaction -f "$f" \
    -c "insert into platform.schema_migrations (filename, checksum) values ('$name', '$sum')"
done
echo "database is up to date"
