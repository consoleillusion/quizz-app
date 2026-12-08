#!/usr/bin/env bash
# Moves the site's database from Turso to sqld on this machine, published with
# Tailscale Funnel, and points Vercel at it. Run from anywhere:
#   deploy/setup-sqld.sh
# Needs: podman, tailscale, turso (logged in), bun, curl; the repo linked with `bunx vercel link`.
# Safe to run again: finished steps are skipped.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
TURSO_DB="${TURSO_DB:-techstudy-srs}"
CONF="$HOME/.config/sqld"
LOAD_URL="http://127.0.0.1:8080"

step() {
  # Purpose: print a numbered step heading
  echo; echo "== $*"
}

die() {
  # Purpose: print an error and stop
  echo "error: $*" >&2
  exit 1
}

wait_ready() {
  # Purpose: wait up to 60s for sqld on localhost to answer
  for _ in $(seq 60); do
    curl -sf "$LOAD_URL/health" > /dev/null && return
    sleep 1
  done
  die "sqld did not start; see: podman logs sqld-load"
}

tables() {
  # Purpose: list the user tables of the database at $1, one per line
  turso db shell "$1" "select name from sqlite_schema where type='table' and name not like 'sqlite_%' order by name" | tail -n +2
}

count() {
  # Purpose: print the row count of table $2 in the database at $1
  turso db shell "$1" "select count(*) from \"$2\"" | tail -1 | tr -d ' '
}

check_tools() {
  # Purpose: stop early if a needed tool or the Vercel link is missing
  for t in podman tailscale turso bun curl; do
    command -v "$t" > /dev/null || die "$t is not installed"
  done
  [ -f "$REPO/.vercel/project.json" ] || die "run 'bunx vercel link' in $REPO first"
}

make_key() {
  # Purpose: create the sqld key and Vercel token once
  step "1. Key and token"
  mkdir -p "$CONF"
  if [ -s "$CONF/token" ] && [ -s "$CONF/sqld.pub.pem" ]; then
    echo "already made: $CONF"
    return
  fi
  bun "$REPO/deploy/make-sqld-token.ts" "$CONF/sqld.pub.pem" > "$CONF/token"
  chmod 600 "$CONF/token"
}

load_data() {
  # Purpose: stop Turso writes and copy its data into a new sqld volume, checking every table
  step "2. Copy the data from Turso"
  if podman volume exists sqld-data; then
    echo "volume sqld-data already exists; skipping (remove it to load again)"
    return
  fi
  systemctl --user stop quizapp sqld 2> /dev/null || true
  read -r -p "This stops the live site writing to Turso (downtime starts). Continue? [y/N] " ok
  [ "$ok" = y ] || [ "$ok" = Y ] || die "stopped; nothing changed"
  podman volume create sqld-data > /dev/null
  podman rm -f sqld-load > /dev/null 2>&1 || true
  podman run -d --name sqld-load -p 127.0.0.1:8080:8080 -v sqld-data:/var/lib/sqld \
    ghcr.io/tursodatabase/libsql-server:latest > /dev/null
  wait_ready
  turso db tokens invalidate "$TURSO_DB"
  turso db shell "$TURSO_DB" .dump > "$CONF/turso-dump.sql"
  turso db shell "$LOAD_URL" < "$CONF/turso-dump.sql"
  local bad=0 t a b
  for t in $(tables "$TURSO_DB"); do
    a=$(count "$TURSO_DB" "$t"); b=$(count "$LOAD_URL" "$t")
    printf '  %-28s turso=%s local=%s\n' "$t" "$a" "$b"
    [ "$a" = "$b" ] || bad=1
  done
  podman rm -f sqld-load > /dev/null
  if [ "$bad" = 1 ]; then
    podman volume rm sqld-data > /dev/null
    die "row counts differ; the local copy was removed. Turso still has everything (dump: $CONF/turso-dump.sql)"
  fi
}

start_sqld() {
  # Purpose: install and start the sqld service with token checking on
  step "3. Start sqld"
  mkdir -p "$HOME/.config/containers/systemd"
  cp "$REPO/deploy/sqld.container" "$HOME/.config/containers/systemd/"
  systemctl --user daemon-reload
  systemctl --user restart sqld
  wait_ready
  loginctl enable-linger "$USER" 2> /dev/null || sudo loginctl enable-linger "$USER"
}

publish() {
  # Purpose: publish sqld with Funnel and print its public address
  step "4. Tailscale Funnel"
  tailscale funnel --https=443 off > /dev/null 2>&1 || true
  tailscale funnel --bg 8080
  URL="https://$(tailscale status --json | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).Self.DNSName.replace(/\.$/, ""))')"
  echo "database address: $URL"
}

point_vercel() {
  # Purpose: set Vercel's production database address and token
  step "5. Vercel settings"
  cd "$REPO"
  for name in SRS_DATABASE_URL SRS_DATABASE_TOKEN; do
    bunx vercel env rm "$name" production --yes > /dev/null 2>&1 || true
  done
  printf '%s' "$URL" | bunx vercel env add SRS_DATABASE_URL production
  bunx vercel env add SRS_DATABASE_TOKEN production < "$CONF/token"
}

check_tools
make_key
load_data
start_sqld
publish
point_vercel
step "Done"
echo "Push to GitHub (or run 'bunx vercel deploy --prod') so Vercel redeploys with these settings."
