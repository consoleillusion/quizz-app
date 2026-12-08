#!/usr/bin/env bash
# Runs inside the tools container, in the same pod as a temporary sqld (127.0.0.1:8080).
# Stops Turso writes, copies the data into sqld and checks every table's row count.
# Needs TURSO_API_TOKEN and TURSO_DB; writes the dump to /out/turso-dump.sql.
set -euo pipefail
LOCAL=http://127.0.0.1:8080

die() {
  # Purpose: print an error and stop
  echo "error: $*" >&2
  exit 1
}

wait_ready() {
  # Purpose: wait up to 60s for the temporary sqld to answer
  for _ in $(seq 60); do
    curl -sf "$LOCAL/health" > /dev/null && return
    sleep 1
  done
  die "sqld did not start"
}

tables() {
  # Purpose: list the tables of the database at $1, one per line
  turso db shell "$1" "select name from sqlite_schema where type='table' and name not like 'sqlite_%' order by name" | tail -n +2
}

count() {
  # Purpose: print the row count of table $2 in the database at $1
  turso db shell "$1" "select count(*) from \"$2\"" | tail -1 | tr -d ' '
}

wait_ready
echo y | turso db tokens invalidate "$TURSO_DB"
turso db shell "$TURSO_DB" .dump > /out/turso-dump.sql
turso db shell "$LOCAL" < /out/turso-dump.sql
bad=0
for t in $(tables "$TURSO_DB"); do
  a=$(count "$TURSO_DB" "$t"); b=$(count "$LOCAL" "$t")
  printf '  %-28s turso=%s local=%s\n' "$t" "$a" "$b"
  [ "$a" = "$b" ] || bad=1
done
[ "$bad" = 0 ] || die "row counts differ"
