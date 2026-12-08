#!/usr/bin/env bash
# Moves the site's database from Turso to a Podman pod on this machine (sqld + a Tailscale
# Funnel sidecar) and points Vercel at it. The machine needs only Podman 5+ and systemd;
# the one-off tools (Bun, Turso and Vercel CLIs) run in a throwaway container.
#   deploy/sqld/setup.sh
# Asks once for: a Turso API token, a Vercel token and a Tailscale auth key.
# Safe to run again: finished steps are skipped.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$DIR/../.." && pwd)"
CONF="$HOME/.config/sqld"
QUADLET="$HOME/.config/containers/systemd"
TOOLS=localhost/sqld-tools
TURSO_DB="${TURSO_DB:-techstudy-live}"
TS_SOCKET=/tmp/tailscaled.sock

step() {
  # Purpose: print a step heading
  echo; echo "== $*"
}

die() {
  # Purpose: print an error and stop
  echo "error: $*" >&2
  exit 1
}

ask_secret() {
  # Purpose: read secret $1 into file $2 as NAME=value, unless the file already has it
  local name="$1" file="$2" hint="$3" value
  grep -q "^$name=" "$file" 2> /dev/null && return
  read -r -s -p "$name ($hint): " value; echo
  [ -n "$value" ] || die "$name is needed"
  printf '%s=%s\n' "$name" "$value" >> "$file"
  chmod 600 "$file"
}

tools() {
  # Purpose: run a command in the tools container with the setup secrets and folders
  podman run --rm --env-file "$CONF/setup.env" -e TURSO_DB="$TURSO_DB" \
    -v "$CONF:/out:z" -v "$DIR:/w:ro,z" "$@"
}

check_host() {
  # Purpose: stop early if Podman or the Vercel link is missing
  command -v podman > /dev/null || die "podman is not installed"
  local major
  major=$(podman version --format '{{.Client.Version}}' | cut -d. -f1)
  [ "$major" -ge 5 ] || die "Podman 5 or later is needed for Quadlet pods"
  #[ -f "$REPO/.vercel/project.json" ] || die "the repo is not linked to Vercel (.vercel/project.json is missing)"
  [ -f "$REPO/.vercel/repo.json" ] || die "the repo is not linked to Vercel (.vercel/project.json is missing)"
}

secrets() {
  # Purpose: collect the three tokens once
  step "Tokens"
  mkdir -p "$CONF"
  ask_secret TURSO_API_TOKEN "$CONF/setup.env" "Turso dashboard > Settings > API Tokens"
  ask_secret VERCEL_TOKEN "$CONF/setup.env" "vercel.com/account/tokens"
  ask_secret TS_AUTHKEY "$CONF/tailscale.env" "Tailscale admin > Settings > Keys"
}

build_tools() {
  # Purpose: build the throwaway tools image
  step "Tools image"
  podman build -q -t "$TOOLS" -f "$DIR/tools.Containerfile" "$DIR" > /dev/null
}

make_key() {
  # Purpose: create the sqld key and Vercel token once
  step "Key and token"
  if [ -s "$CONF/token" ] && [ -s "$CONF/sqld.pub.pem" ]; then
    echo "already made"
    return
  fi
  tools "$TOOLS" bun /w/make-token.ts /out/sqld.pub.pem > "$CONF/token"
  chmod 600 "$CONF/token"
}

copy_data() {
  # Purpose: stop Turso writes and copy its data into the sqld volume, checking every table
  step "Copy the data from Turso"
  if podman volume exists sqld-data; then
    echo "volume sqld-data already exists; skipping (remove it to copy again)"
    return
  fi
  read -r -p "This stops the live site writing to Turso (downtime starts). Continue? [y/N] " ok
  [ "$ok" = y ] || [ "$ok" = Y ] || die "stopped; nothing changed"
  podman volume create sqld-data > /dev/null
  podman pod rm -f sqld-load > /dev/null 2>&1 || true
  podman pod create --name sqld-load > /dev/null
  podman run -d --pod sqld-load -v sqld-data:/var/lib/sqld ghcr.io/tursodatabase/libsql-server:latest > /dev/null
  if ! tools --pod sqld-load "$TOOLS" bash /w/copy-data.sh; then
    podman pod rm -f sqld-load > /dev/null
    podman volume rm sqld-data > /dev/null
    die "copy failed; the local copy was removed. Turso still has everything (dump: $CONF/turso-dump.sql)"
  fi
  podman pod rm -f sqld-load > /dev/null
}

start_pod() {
  # Purpose: install the Quadlet pod and start it at boot and now
  step "Start the pod"
  mkdir -p "$QUADLET"
  cp "$DIR/sqld.pod" "$DIR/sqld.container" "$DIR/sqld-tailscale.container" "$QUADLET/"
  cp "$DIR/serve.json" "$CONF/serve.json"
  systemctl --user daemon-reload
  systemctl --user restart sqld-pod
  loginctl enable-linger "$USER" 2> /dev/null || sudo loginctl enable-linger "$USER"
}

funnel_url() {
  # Purpose: wait for the sidecar to join the tailnet and set URL to its Funnel address
  step "Funnel address"
  local name=""
  for _ in $(seq 90); do
    name=$(podman exec sqld-tailscale tailscale --socket="$TS_SOCKET" status --json 2> /dev/null \
      | podman run --rm -i "$TOOLS" bun -e 'const s = JSON.parse(await Bun.stdin.text()); console.log(s.BackendState === "Running" ? s.Self.DNSName.replace(/\.$/, "") : "")' 2> /dev/null || true)
    [ -n "$name" ] && break
    sleep 2
  done
  [ -n "$name" ] || die "Tailscale did not come up; see: podman logs sqld-tailscale"
  URL="https://$name"
  echo "$URL"
}

point_vercel() {
  # Purpose: set Vercel's production database address and token
  step "Vercel settings"
  #tools -e DB_URL="$URL" -v "$REPO/.vercel:/repo/.vercel:z" -w /repo "$TOOLS" bash -c '
  tools -e DB_URL="$URL" -v "$REPO:/repo:z" -w /repo "$TOOLS" bash -c '
    for n in SRS_DATABASE_URL SRS_DATABASE_TOKEN; do
      vercel env rm "$n" production --yes --token "$VERCEL_TOKEN" > /dev/null 2>&1 || true
    done
    printf "%s" "$DB_URL" | vercel env add SRS_DATABASE_URL production --token "$VERCEL_TOKEN"
    vercel env add SRS_DATABASE_TOKEN production --token "$VERCEL_TOKEN" < /out/token'
}

check_host
secrets
build_tools
make_key
copy_data
start_pod
funnel_url
point_vercel
step "Done"
echo "Push to GitHub so Vercel redeploys with the new database. The tools image can be removed: podman rmi $TOOLS"
