# shellcheck shell=bash
# Sourced by backup.sh and restore.sh. Splits a PostgreSQL URL so the password reaches the
# PostgreSQL tools through PGPASSWORD and never through a command line (visible in `ps`).

fail() {
  echo "error: $*" >&2
  exit 1
}

# load_pg_url VAR_NAME: reads the URL from that variable; sets PG_URL (no password) and
# exports PGPASSWORD. Messages name the variable, never its value.
load_pg_url() {
  local name="$1" url="${!1:-}" pattern encoded
  [ -n "$url" ] || fail "$name is not set. Set it to a postgresql:// URL."
  pattern='^(postgres(ql)?://[^:@/?#]+)(:([^@/?#]*))?(@[^/?#]+/[^/?#]+.*)$'
  [[ "$url" =~ $pattern ]] || fail "$name is not a postgresql://user:password@host/database URL (its value is not shown)."
  PG_URL="${BASH_REMATCH[1]}${BASH_REMATCH[5]}"
  encoded="${BASH_REMATCH[4]:-}"
  if [ -n "$encoded" ]; then
    # Percent-decode; a literal backslash is escaped first because printf %b expands it.
    encoded="${encoded//\\/\\\\}"
    PGPASSWORD="$(printf '%b' "${encoded//%/\\x}")"
    export PGPASSWORD
  fi
}

require_tools() {
  local tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null || fail "$tool not found. Install the PostgreSQL 16 client tools."
  done
}
