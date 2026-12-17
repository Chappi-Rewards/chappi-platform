#!/usr/bin/env bash
# Applies any new migrations, then starts the API. A failed migration stops the start.
set -euo pipefail
bash db/migrate.sh
exec node dist/apps/api/src/main.js
