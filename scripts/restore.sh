#!/usr/bin/env bash
# Restores a dump made by scripts/backup.sh. See docs/BACKUP.md.
#   RESTORE_DATABASE_URL=postgresql://... bash scripts/restore.sh file.dump
# The target must be empty. With --overwrite-existing-data, objects that are also in the
# dump are replaced. Everything runs in one transaction: a failure changes nothing.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/lib/pg-url.sh"

usage="usage: RESTORE_DATABASE_URL=... bash scripts/restore.sh <file.dump> [--overwrite-existing-data]"
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then fail "$usage"; fi
file="$1"
overwrite="${2:-}"
[ -z "$overwrite" ] || [ "$overwrite" = "--overwrite-existing-data" ] || fail "unknown option: $overwrite. $usage"
[ -f "$file" ] || fail "no such file: $file"
[ "$(head -c 5 "$file" | tr -d '\0')" = "PGDMP" ] || fail "not a custom-format pg_dump file: $file"
load_pg_url RESTORE_DATABASE_URL
require_tools pg_restore psql
pg_restore --list "$file" >/dev/null || fail "the dump cannot be read (truncated or from a newer pg_dump): $file"

query() {
  psql --no-psqlrc --no-password --tuples-only --no-align --set=ON_ERROR_STOP=1 --dbname="$PG_URL" --command="$1"
}

# Every table, view, sequence and enum outside PostgreSQL's own schemas.
existing="$(query "
  SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('r','p','v','m','S','f')
            AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%')
       + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typtype = 'e' AND n.nspname NOT IN ('pg_catalog','information_schema'))")"
database="$(query "SELECT current_database()")"

clean=()
if [ "$existing" != "0" ]; then
  [ -n "$overwrite" ] || fail "database \"$database\" is not empty ($existing objects). Restore into a new database, or pass --overwrite-existing-data to replace its contents."
  clean=(--clean --if-exists)
fi

# ${clean[@]+...}: an empty array is "unbound" under set -u in macOS's bash 3.2.
pg_restore --no-owner --no-privileges --no-password --exit-on-error --single-transaction \
  ${clean[@]+"${clean[@]}"} --dbname="$PG_URL" "$file"
query "ANALYZE" >/dev/null
echo "restore finished into database \"$database\""
