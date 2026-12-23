#!/usr/bin/env bash
# Dumps one PostgreSQL database to a custom-format file. See docs/BACKUP.md.
#   BACKUP_DATABASE_URL=postgresql://... bash scripts/backup.sh /secure/backup/dir
# The file holds user data and OAuth tokens: it is created readable by you only, and must
# be encrypted before it leaves this machine.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/lib/pg-url.sh"

[ "$#" -eq 1 ] || fail "usage: BACKUP_DATABASE_URL=... bash scripts/backup.sh <existing-output-directory>"
[ -d "$1" ] || fail "output directory does not exist: $1"
out_dir="$(cd "$1" && pwd -P)"
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
case "$out_dir/" in
  "$repo_dir"/*) fail "refusing to write a dump inside the repository: $out_dir" ;;
esac
load_pg_url BACKUP_DATABASE_URL
require_tools pg_dump pg_restore psql
require_same_major pg_dump

umask 077
file="$out_dir/shipweekend-$(date -u +%Y%m%dT%H%M%SZ).dump"
partial="$file.partial"
if [ -e "$file" ] || [ -e "$partial" ]; then fail "file already exists: $file"; fi
trap 'rm -f "$partial"' EXIT

pg_dump --format=custom --no-owner --no-privileges --no-password --file="$partial" --dbname="$PG_URL"
# Reads and decompresses every block (--list reads only the table of contents at the start).
pg_restore --file=/dev/null "$partial" || fail "the dump cannot be read back"
tables="$(pg_restore --list "$partial" | grep -c ' TABLE DATA ')" || fail "the dump contains no table data"
mv "$partial" "$file"
echo "backup written: $file ($(wc -c <"$file" | tr -d ' ') bytes, $tables tables)"
