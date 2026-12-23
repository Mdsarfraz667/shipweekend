#!/usr/bin/env bash
# Restores a dump made by scripts/backup.sh. See docs/BACKUP.md.
#   RESTORE_DATABASE_URL=postgresql://... bash scripts/restore.sh file.dump
# The target must be empty. With --overwrite-existing-data, objects that are also in the
# dump are replaced and other objects stay. Everything runs in one transaction: a failure changes nothing.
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
require_same_major pg_restore
# Reads and decompresses the whole file, so a damaged one is refused before the target is touched.
pg_restore --file=/dev/null "$file" || fail "the dump is damaged or from a newer pg_dump: $file"

# Every table, view, sequence and enum outside PostgreSQL's own schemas that is not part of
# an extension (hosts often preinstall some, such as pg_stat_statements).
existing="$(pg_query "
  WITH own AS (
    SELECT 'pg_class'::regclass AS catalog, oid, relnamespace AS namespace FROM pg_class
     WHERE relkind IN ('r','p','v','m','S','f')
    UNION ALL
    SELECT 'pg_type'::regclass, oid, typnamespace FROM pg_type WHERE typtype = 'e'
  )
  SELECT count(*) FROM own JOIN pg_namespace n ON n.oid = own.namespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = own.catalog AND d.objid = own.oid AND d.deptype = 'e')")"
database="$(pg_query "SELECT current_database()")"

clean=()
if [ "$existing" != "0" ]; then
  [ -n "$overwrite" ] || fail "database \"$database\" is not empty ($existing objects). Restore into a new database, or pass --overwrite-existing-data to replace the tables that are in the dump, including _prisma_migrations. Other tables stay."
  clean=(--clean --if-exists)
fi

# ${clean[@]+...}: an empty array is "unbound" under set -u in macOS's bash 3.2.
pg_restore --no-owner --no-privileges --no-password --exit-on-error --single-transaction \
  ${clean[@]+"${clean[@]}"} --dbname="$PG_URL" "$file"
pg_query "ANALYZE" >/dev/null
echo "restore finished into database \"$database\""
