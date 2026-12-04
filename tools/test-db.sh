#!/usr/bin/env bash
# Runs all SQL migrations on a fresh Postgres and executes the SQL integration tests.
# Uses $DATABASE_URL if set (CI service container); otherwise starts a throwaway local cluster.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIGRATIONS="$ROOT/packages/db/migrations"
TESTS="$ROOT/packages/db/test"

if [[ -z "${DATABASE_URL:-}" ]]; then
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  [[ -x "$PGBIN/initdb" ]] || { echo "Postgres not found. Set DATABASE_URL or install PostgreSQL 16+."; exit 1; }
  TMP="$(mktemp -d)"
  AS=()
  if [[ $EUID -eq 0 ]]; then chown postgres "$TMP"; AS=(runuser -u postgres --); fi
  trap '"${AS[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
  "${AS[@]}" "$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
  "${AS[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -o "-k $TMP -p 54329 -h ''" -l "$TMP/log" -w start >/dev/null
  DATABASE_URL="postgresql://postgres@/postgres?host=$TMP&port=54329"
fi

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c 'drop database if exists salon_test' -c 'create database salon_test'
TEST_URL="$(echo "$DATABASE_URL" | sed -E 's#^(postgres(ql)?://[^/]*)/[^?]*#\1/salon_test#')"

for f in "$MIGRATIONS"/*.sql; do
  echo "migrate: $(basename "$f")"
  psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
for f in "$TESTS"/*.test.sql; do
  echo "test: $(basename "$f")"
  psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
