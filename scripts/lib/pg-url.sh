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
  local name="$1" url="${!1:-}" pattern encoded query
  [ -n "$url" ] || fail "$name is not set. Set it to a postgresql:// URL."
  # No "@" after the host starts: an unencoded one in the password would move part of the
  # password into PG_URL. Write it as %40.
  pattern='^(postgres(ql)?://[^:@/?#]+)(:([^@/?#]*))?(@[^@/?#]+/[^@/?#]+([?]([^@#]*))?)$'
  [[ "$url" =~ $pattern ]] || fail "$name is not a postgresql://user:password@host/database URL (its value is not shown)."
  PG_URL="${BASH_REMATCH[1]}${BASH_REMATCH[5]}"
  encoded="${BASH_REMATCH[4]:-}"
  query="${BASH_REMATCH[7]:-}"
  # A "%" in a parameter name could spell "password" in another way.
  if [[ "$query" =~ [Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]= ]] || [[ "$query" =~ (^|&)[^=\&]*% ]]; then
    fail "$name has a password in its query string; put it before the host (its value is not shown)."
  fi
  if [ -n "$encoded" ]; then
    # Percent-decode; a literal backslash is escaped first because printf %b expands it.
    encoded="${encoded//\\/\\\\}"
    PGPASSWORD="$(printf '%b' "${encoded//%/\\x}")"
    export PGPASSWORD
  fi
}

pg_query() {
  psql --no-psqlrc --no-password --tuples-only --no-align --set=ON_ERROR_STOP=1 --dbname="$PG_URL" --command="$1"
}

# require_same_major TOOL: TOOL and the server must have the same major version. A newer
# pg_restore sends settings an older server rejects, a newer pg_dump writes files an older
# pg_restore cannot read, and an older pg_dump refuses the server.
require_same_major() {
  local tool="$1" tool_major server_num server_major
  tool_major="$("$tool" --version | sed -E 's/^[^)]*[)] ([0-9]+).*$/\1/')"
  server_num="$(pg_query "SHOW server_version_num")" || fail "cannot connect to the database"
  server_major="$((server_num / 10000))"
  [ "$tool_major" = "$server_major" ] ||
    fail "$tool is version $tool_major but the server is version $server_major. Put the PostgreSQL $server_major client tools first in PATH."
}

require_tools() {
  local tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null || fail "$tool not found. Install the PostgreSQL client tools of the server's major version."
  done
}
