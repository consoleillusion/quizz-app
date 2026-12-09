#!/usr/bin/env bash
# Runs the site's SRS server (the Rust `srs` program) in a Podman pod on this machine, with a
# Tailscale Funnel sidecar, and points Vercel at it. Moves the data from the sqld pod if there is one.
# The machine needs only Podman 5+ with Quadlet and systemd; Bun and the Vercel CLI run in a
# throwaway container.
#   deploy/srs/setup.sh
# Run it again after a pull that changes srs/schema or .srs: finished steps are skipped, and the
# project files and images are refreshed.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$DIR/../.." && pwd)"
CONF="$HOME/.config/srs"
OLD="$HOME/.config/sqld"
QUADLET="$HOME/.config/containers/systemd"
TOOLS=localhost/srs-tools
SITE_ORIGIN="${SITE_ORIGIN:-https://techstudy.app}"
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
  # Purpose: read secret $1 into file $2 as NAME=value, unless the file already has a non-empty value for it
  local name="$1" file="$2" hint="$3" value
  grep -Eq "^$name=.+" "$file" 2> /dev/null && return
  [ -f "$file" ] && sed -i "/^$name=/d" "$file"
  read -r -s -p "$name ($hint): " value; echo
  value="${value#"$name="}"
  [ -n "$value" ] || die "$name is needed"
  printf '%s=%s\n' "$name" "$value" >> "$file"
  chmod 600 "$file"
}

ensure_setting() {
  # Purpose: add NAME=value ($1, $2) to srs.env unless it already has a non-empty value for NAME
  grep -Eq "^$1=.+" "$CONF/srs.env" && return
  sed -i "/^$1=/d" "$CONF/srs.env"
  printf '%s=%s\n' "$1" "$2" >> "$CONF/srs.env"
}

normalise_opaque() {
  # Purpose: put OPAQUE_SERVER_SETUP in the form the server reads (base64url, no '=' padding), or ask again
  local v d
  v=$(grep -m1 '^OPAQUE_SERVER_SETUP=' "$CONF/srs.env" | cut -d= -f2-)
  v="${v#OPAQUE_SERVER_SETUP=}"
  if ! [[ "$v" =~ ^[A-Za-z0-9_-]{171}$ ]]; then
    # A value base64-encoded once more (as a build log prints it) decodes to the real one, padded or not.
    local p
    p=$(printf '%s' "$v" | tr -d '=[:space:]' | tr -- '-_' '+/')
    while [ $(( ${#p} % 4 )) -ne 0 ]; do p="$p="; done
    d=$(printf '%s' "$p" | base64 -d 2> /dev/null | tr -d '\r\n' || true)
    if [[ "$d" =~ ^[A-Za-z0-9_-]{171}$ ]]; then
      echo "note: OPAQUE_SERVER_SETUP was base64-encoded once more (as printed in a build log); using the decoded value"
      v="$d"
    else
      v=$(printf '%s' "$v" | tr '+/' '-_' | tr -d '=[:space:]')
    fi
  fi
  sed -i '/^OPAQUE_SERVER_SETUP=/d' "$CONF/srs.env"
  # A server setup is 128 bytes: 171 base64url characters.
  if [[ "$v" =~ ^[A-Za-z0-9_-]{171}$ ]]; then
    printf 'OPAQUE_SERVER_SETUP=%s\n' "$v" >> "$CONF/srs.env"
  else
    echo "OPAQUE_SERVER_SETUP in $CONF/srs.env is not a server setup value: it is ${#v} characters after clean-up, and one is 171."
    ask_secret OPAQUE_SERVER_SETUP "$CONF/srs.env" "the value the site used; a new one locks every account out"
  fi
}

tools() {
  # Purpose: run a command in the tools container with the setup secrets and this folder at /w
  podman run --rm --env-file "$CONF/setup.env" -v "$DIR:/w:ro,z" "$@"
}

check_host() {
  # Purpose: stop early if Podman is too old or the repo is not linked to Vercel
  command -v podman > /dev/null || die "podman is not installed"
  local major
  major=$(podman version --format '{{.Client.Version}}' | cut -d. -f1)
  [ "$major" -ge 5 ] || die "Podman 5 or later is needed for Quadlet pods"
  [ -f "$REPO/.vercel/project.json" ] || [ -f "$REPO/.vercel/repo.json" ] || die "the repo is not linked to Vercel (run: bunx vercel link)"
}

settings() {
  # Purpose: write the server's settings and make sure every secret has a value, asking for any that are missing or empty
  step "Settings"
  mkdir -p "$CONF"
  [ -f "$CONF/setup.env" ] || grep -sh '^VERCEL_TOKEN=' "$OLD/setup.env" > "$CONF/setup.env" || true
  [ -f "$CONF/tailscale.env" ] || cp "$OLD/tailscale.env" "$CONF/tailscale.env" 2> /dev/null || true
  [ -f "$CONF/srs.env" ] || grep -sh '^OPAQUE_SERVER_SETUP=' "$REPO/.env" > "$CONF/srs.env" || true
  touch "$CONF/srs.env" "$CONF/setup.env" "$CONF/tailscale.env"
  # The server's other settings, added to srs.env when missing; a value already there is kept.
  ensure_setting SRS_TRANSPORT bearer
  ensure_setting SRS_CORS_ORIGINS "$SITE_ORIGIN"
  ensure_setting SRS_TRUSTED_PROXY_HOPS 1
  chmod 600 "$CONF/setup.env" "$CONF/tailscale.env" "$CONF/srs.env"
  # Podman reads env files literally, so quotes around a value would become part of it.
  sed -i -E "s/^([A-Z_]+)=[\"'](.*)[\"']\$/\\1=\\2/" "$CONF/srs.env" "$CONF/setup.env" "$CONF/tailscale.env"
  # An empty value (as `vercel env pull` writes a Sensitive variable) counts as missing.
  ask_secret OPAQUE_SERVER_SETUP "$CONF/srs.env" "the value the site used; a new one locks every account out"
  normalise_opaque
  ask_secret VERCEL_TOKEN "$CONF/setup.env" "vercel.com/account/tokens"
  ask_secret TS_AUTHKEY "$CONF/tailscale.env" "Tailscale admin > Settings > Keys"
  # The server reads the schemas and migrations from here, so it never sees the rest of the repo.
  rm -rf "$CONF/project" && mkdir -p "$CONF/project/srs"
  cp -r "$REPO/.srs" "$CONF/project/.srs"
  cp -r "$REPO/srs/schema" "$CONF/project/srs/schema"
  cp "$DIR/serve.json" "$CONF/serve.json"
}

build_images() {
  # Purpose: build the tools image and the srs image (the first srs build compiles it, which takes several minutes)
  step "Images"
  podman build -q -t "$TOOLS" -f "$DIR/tools.Containerfile" "$DIR" > /dev/null
  podman build -t localhost/srs -f "$DIR/srs.Containerfile" "$DIR"
}

preflight() {
  # Purpose: start the server once on a throwaway empty database with the real settings, before anything is stopped
  step "Check the server starts"
  podman rm -f srs-preflight > /dev/null 2>&1 || true
  podman run -d --name srs-preflight --env-file "$CONF/srs.env" \
    --tmpfs /data:rw,mode=1777 --tmpfs /backups:rw,mode=1777 \
    -v "$CONF/project:/project:ro,z" localhost/srs serve > /dev/null
  for _ in $(seq 15); do
    if timeout 10 podman exec srs-preflight /srs health > /dev/null 2>&1; then
      podman rm -f srs-preflight > /dev/null
      echo "ok"
      return
    fi
    sleep 2
  done
  echo "---- the server's output"
  podman logs srs-preflight 2>&1 | tail -30
  podman rm -f srs-preflight > /dev/null 2>&1 || true
  die "the server does not start with these settings (see above); nothing was stopped or changed. Settings: $CONF/srs.env"
}

copy_volume() {
  # Purpose: copy volume $1 into a new volume $2
  podman volume create "$2" > /dev/null
  podman run --rm -v "$1:/from:ro" -v "$2:/to" "$TOOLS" cp -a /from/. /to/
}

copy_data() {
  # Purpose: stop the sqld pod and copy its database and Tailscale identity into the srs volumes
  step "Data"
  if podman volume exists srs-data; then
    echo "volume srs-data already exists; skipping (remove it to copy again)"
    return
  fi
  if ! podman volume exists sqld-data; then
    echo "no sqld-data volume: the server starts with an empty database"
    return
  fi
  read -r -p "This stops the sqld pod, so the site is down until Vercel redeploys. Continue? [y/N] " ok
  [ "$ok" = y ] || [ "$ok" = Y ] || die "stopped; nothing changed"
  systemctl --user stop sqld-pod 2> /dev/null || true
  podman volume create srs-data > /dev/null
  podman pod rm -f srs-copy > /dev/null 2>&1 || true
  podman pod create --name srs-copy > /dev/null
  podman run -d --pod srs-copy -v sqld-data:/var/lib/sqld ghcr.io/tursodatabase/libsql-server:latest > /dev/null
  if ! tools --pod srs-copy -v sqld-data:/sqld -v srs-data:/data "$TOOLS" bun /w/copy-data.ts; then
    podman pod rm -f srs-copy > /dev/null
    podman volume rm srs-data > /dev/null
    systemctl --user start sqld-pod || true
    die "copy failed; sqld was restarted and nothing changed"
  fi
  podman pod rm -f srs-copy > /dev/null
  podman volume exists srs-tailscale-state || ! podman volume exists sqld-tailscale-state || copy_volume sqld-tailscale-state srs-tailscale-state
  # The sqld pod's files move out of Quadlet's folder, so it no longer starts at boot; its volumes stay as a backup.
  mkdir -p "$CONF/old-sqld"
  for f in sqld.pod sqld.container sqld-tailscale.container; do
    [ -f "$QUADLET/$f" ] && mv "$QUADLET/$f" "$CONF/old-sqld/"
  done
  systemctl --user daemon-reload
}

own_volumes() {
  # Purpose: give the server's user (10001 in the srs image) its data and backup folders, which it must write to
  podman run --rm -v srs-data:/data -v srs-backups:/backups "$TOOLS" chown -R 10001:10001 /data /backups
}

show_logs() {
  # Purpose: print why the server does not start: its journal, then one run in the foreground with its own error
  echo; echo "---- journalctl --user -u srs (last 30 lines)"
  journalctl --user -u srs -n 30 --no-pager 2>&1 || true
  systemctl --user stop srs 2> /dev/null || true
  echo; echo "---- the server run once in the foreground (stops after 20s)"
  timeout 20 podman run --rm --env-file "$CONF/srs.env" -v srs-data:/data -v srs-backups:/backups \
    -v "$CONF/project:/project:ro,z" localhost/srs serve 2>&1 | tail -30 || true
}

start_pod() {
  # Purpose: install the Quadlet pod, start it now and at boot, and wait for the server to answer
  step "Start the pod"
  mkdir -p "$QUADLET"
  cp "$DIR/srs.pod" "$DIR/srs.container" "$DIR/srs-tailscale.container" "$QUADLET/"
  systemctl --user daemon-reload
  systemctl --user stop srs-pod 2> /dev/null || true
  systemctl --user reset-failed srs srs-pod srs-tailscale 2> /dev/null || true
  own_volumes
  timeout 180 systemctl --user start srs-pod || { show_logs; die "the pod did not start within 3 minutes"; }
  loginctl enable-linger "$USER" 2> /dev/null || echo "note: to keep the pod running when you log out, run: sudo loginctl enable-linger $USER"
  for _ in $(seq 60); do
    timeout 10 podman exec srs /srs health > /dev/null 2>&1 && return
    sleep 2
  done
  show_logs
  die "the SRS server did not answer within 2 minutes; the output above says why"
}

funnel_url() {
  # Purpose: wait for the sidecar to join the tailnet and set URL to its Funnel address
  step "Funnel address"
  local name=""
  for _ in $(seq 90); do
    name=$(podman exec srs-tailscale tailscale --socket="$TS_SOCKET" status --json 2> /dev/null \
      | podman run --rm -i "$TOOLS" bun -e 'const s = JSON.parse(await Bun.stdin.text()); console.log(s.BackendState === "Running" ? s.Self.DNSName.replace(/\.$/, "") : "")' 2> /dev/null || true)
    [ -n "$name" ] && break
    sleep 2
  done
  [ -n "$name" ] || die "Tailscale did not come up; see: podman logs srs-tailscale"
  URL="https://$name"
  echo "$URL"
}

point_vercel() {
  # Purpose: give Vercel the server's address and remove the database settings the site no longer reads
  step "Vercel settings"
  tools -e SRS_URL="$URL" -v "$REPO:/repo:z" -w /repo "$TOOLS" bash -c '
    for n in PUBLIC_SRS_URL SRS_DATABASE_URL SRS_DATABASE_TOKEN OPAQUE_SERVER_SETUP; do
      vercel env rm "$n" production --yes --token "$VERCEL_TOKEN" > /dev/null 2>&1 || true
    done
    printf "%s" "$SRS_URL" | vercel env add PUBLIC_SRS_URL production --token "$VERCEL_TOKEN"'
}

check_host
settings
build_images
preflight
copy_data
start_pod
funnel_url
point_vercel
step "Done"
echo "Push to GitHub so Vercel rebuilds the site with PUBLIC_SRS_URL."
echo "The tools image can be removed: podman rmi $TOOLS"
