#!/usr/bin/env bash
# Builds a fresh database, applies every migration, runs the invariant tests.
# Usage: ADMIN_URL=postgres://user:pass@host/postgres ./tests/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
: "${ADMIN_URL:?set ADMIN_URL to a role that can create databases}"
db="chappi_test_$$"
base="${ADMIN_URL%/*}"
psql "$ADMIN_URL" -X -q -c "create database $db"
trap 'psql "$ADMIN_URL" -X -q -c "drop database if exists $db with (force)"' EXIT
DATABASE_URL="$base/$db" "$here/migrate.sh" >/dev/null
DATABASE_URL="$base/$db" "$here/migrate.sh" | grep -q "up to date"      # second run applies nothing
psql "$base/$db" -X -q -v ON_ERROR_STOP=1 -f "$here/tests/invariants.sql" 2>&1 | grep -E "PASS|FAIL|ERROR"
echo "all invariant tests passed"
ADMIN_URL="$ADMIN_URL" "$here/tests/concurrency.sh" | tail -1
