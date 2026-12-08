# Exam practice site

Astro + Svelte practice site for Cisco and other certification exams, served at techstudy.app. Questions, tags, accounts and answers live in SRS (the Standard Resource Server, `srs` package), mounted at `/api`. Runs on Bun; self-hosted on a local SQLite file behind Tailscale Funnel (see Self-hosting), or on Vercel with a Turso database.

## Routes

| Path | What it is |
|---|---|
| `/` | the exams (tags of type `exam`) with question and domain counts |
| `/exam/<name>` | one exam: 10 questions at a time, weighted towards the visitor's weakest domains |
| `/exam/<name>/questions` | JSON: `{questions: [[id, domain position], ...]}`; with `filter[id]=a,b,…` (at most 20), those questions rendered for the player |
| `/dashboard` | progress over time, drawn in the browser from the visitor's answers |
| `/session`, `/user` | log in and out, sign up |
| `/api/...` | the SRS JSON:API: `tag`, `question`, `answer`, accounts and sessions |

Page reads go to SRS in-process (`src/lib/srs.ts`); the browser talks to `/api` with the SRS client (`src/lib/account.ts`). OPAQUE runs in the browser, so passwords never reach the server; the session is a bearer token in localStorage. Answers are kept in the browser (IndexedDB) and, when signed in, synced to the account's `answer` rows (`src/lib/progress.ts`). Answers given before signing up move into the new account.

## Data model

The schemas are in `srs/schema`; `bun run srs:init` turns them into `.srs/` (migrations, `schemas.json`, types). Run it again after any schema change and commit `.srs/`.

- `tag`: typed (`vendor`, `exam`, `domain`, `objective`, `topic`, `generic`), named from the vendor down (`cisco`, `cisco:300-435`, `cisco:300-435:5.0`). New tags are private to their owner until made public.
- `question`: one table for every type. Common columns (`type`, `text`, `exhibit`, `explanation`, `bloom`, `difficulty`, `links`) plus a `body` holding the type's own fields, validated against that type's shape, with a table check that `body.type` matches `type`. Every question has at least one tag. Questions belong to whoever wrote them and can be shared or made public; anyone can read public ones.
- `answer`: private to its owner; one row per answer given (`answer`, `points`, `correct`, `answered_at`, `question`).

One table with a typed `body` keeps every read indexed: an exam page reads the question ids of each domain tag and then at most 20 questions by id, rather than joining a table per type.

## Local development

```sh
bun install
bun run srs:init     # prints OPAQUE_SERVER_SETUP: put it in .env
bun run dev
```

Without `SRS_DATABASE_URL` the site uses the local SQLite file `srs.db` (set `SRS_DB_PATH` to change it) and applies `.srs/migrations` on first use.

Copy the question bank from the authoring database (`.db`) into SRS with the site running:

```sh
bun run to-srs --from .db --server http://localhost:4321/api --username <you> --password '<password>' [--answers-of <old username>]
```

Tags and questions keep their ids; the account you name owns them (it is registered if it doesn't exist). Rows already in SRS are skipped, so the script can be run again. The dev server holds a lock on `.db`, so pass a copy (`cp .db /tmp/old.db`) while it runs. Locally, `SRS_RATE_LIMIT_PER_MINUTE=0` in `.env` makes the copy faster.

The question authoring scripts (`scripts/import-questions.ts`, `retag-overlaps.ts`, `clean-cross-tags.ts`) write to `.db`; run `to-srs` afterwards to add the new questions to SRS.

## Self-hosting (local SQLite + Tailscale Funnel)

The standalone Node build serves the site and SRS from one process on a local SQLite file; `tailscale funnel` publishes it at `https://<machine>.<tailnet>.ts.net`.

1. Build: `bun install && bun run build`.
2. `.env` in the checkout (Bun reads it at start):

   | Variable | Value |
   |---|---|
   | `SRS_DATABASE_URL`, `SRS_DATABASE_TOKEN` | unset, so the local file is used |
   | `SRS_DB_PATH` | the database file (default `srs.db` in the checkout); migrations are applied to it at start |
   | `OPAQUE_SERVER_SETUP` | the same value as the Turso/Vercel deployment, or existing accounts can't log in |
   | `SRS_TRUSTED_PROXY_HOPS` | `1`, so the rate limit counts each visitor by the address Funnel forwards |

3. Move the data off Turso (optional; skip for a fresh site). With the old site stopped or idle, so no answers are missed:

   ```sh
   turso db export techstudy-srs --output-file srs.db
   # or: turso db shell techstudy-srs .dump | sqlite3 srs.db
   ```

4. Run it as the `quizapp` user service. `deploy/quizapp.service` binds to `127.0.0.1:4359` only, so Funnel is the only way in and forwarded addresses can't be spoofed:

   ```sh
   mkdir -p ~/.config/systemd/user && cp deploy/quizapp.service ~/.config/systemd/user/
   systemctl --user daemon-reload && systemctl --user enable --now quizapp
   sudo loginctl enable-linger "$USER"   # keep it running when logged out
   ```

5. Publish it (Funnel must be allowed for the machine in the tailnet policy; `--bg` keeps it across restarts):

   ```sh
   tailscale funnel --bg 4359
   tailscale funnel status
   ```

After a pull: `bun install && bun run build && systemctl --user restart quizapp`. Back up with the service stopped: `DB_PATH=srs.db bunx srs backup backups/srs-$(date +%F).db` (`srs backup` reads `DB_PATH`, not `SRS_DB_PATH`).

## Podman

The `Containerfile` builds the same standalone server into an image. The database is `/data/srs.db` on a named volume, and settings come from `.env` at run time (`.env` is never copied into the image). Funnel runs on the host as in Self-hosting.

Run `bun install` once outside the container first, so `bun.lock` matches `package.json`; the image installs with `--frozen-lockfile`.

```sh
podman build -t quizapp .
podman volume create quizapp-data
```

`.env` for the container needs `OPAQUE_SERVER_SETUP` (Vercel's value, to keep existing accounts). Leave out `SRS_DB_PATH`, `HOST` and `PORT`, which the image sets. Podman's `--env-file` reads `KEY=value` lines literally, so don't put quotes around values.

Copy an existing database into the volume (optional; for a database exported from Turso, see Self-hosting step 3):

```sh
podman run --rm -v quizapp-data:/data -v "$PWD/srs.db":/in.db:ro,z quizapp cp /in.db /data/srs.db
```

Try it in the foreground:

```sh
podman run --rm --name quizapp -p 127.0.0.1:4359:4359 -v quizapp-data:/data --env-file .env quizapp
```

Run it as the `quizapp` user service with Quadlet. `deploy/quizapp.container` publishes on `127.0.0.1:4359` only. Use it instead of `deploy/quizapp.service`, not as well, since both become `quizapp.service`:

```sh
mkdir -p ~/.config/containers/systemd && cp deploy/quizapp.container ~/.config/containers/systemd/
systemctl --user daemon-reload && systemctl --user start quizapp
sudo loginctl enable-linger "$USER"   # keep it running when logged out
tailscale funnel --bg 4359
```

The `[Install]` section starts it at boot; Quadlet units are not `enable`d. Logs: `journalctl --user -u quizapp -f`. Health: `podman healthcheck run quizapp`.

To update: `podman build -t quizapp . && systemctl --user restart quizapp`. Migrations in `.srs/` are applied at start.

To back up: stop the service, then `mkdir -p backups && podman volume export quizapp-data -o backups/quizapp-$(date +%F).tar`, then start it again.

## Site on Vercel, database on this machine

The site stays on Vercel; its database runs here in a Podman pod: sqld (Turso's server) plus a Tailscale sidecar that
publishes it with Funnel as `techstudy-db.<tailnet>.ts.net`. The machine needs only Podman 5+ and systemd.

Run `deploy/sqld/setup.sh` once, then push to redeploy. It asks for a Turso API token, a Vercel token and a Tailscale
auth key, asks before taking the site down, copies the data off Turso (checking every table's row count), starts the
`sqld-pod` user service and sets `SRS_DATABASE_URL` and `SRS_DATABASE_TOKEN` in Vercel. Tokens and keys are kept in
`~/.config/sqld/`. `vercel.json` runs the functions in Sydney, near the database.

## Vercel

Vercel builds pick the Vercel adapter (Bun runtime); local builds use the standalone Node adapter (`bun run build && bun run start`).

Set these in the Vercel project:

| Variable | Value |
|---|---|
| `SRS_DATABASE_URL` | the Turso database URL (`turso db show <db> --url`) |
| `SRS_DATABASE_TOKEN` | a token for it (`turso db tokens create <db>`) |
| `OPAQUE_SERVER_SETUP` | the value `srs:init` printed; keep it, or every account stops working |
| `SRS_TRUSTED_PROXY_HOPS` | `1`, so the rate limit counts each visitor by the address Vercel forwards |

Before the first deploy, and after every schema change, apply the migrations to the remote database from your machine with the same two database variables set:

```sh
SRS_DATABASE_URL=... SRS_DATABASE_TOKEN=... bun run srs:migrate
```

To publish the question bank, build the database here and upload it:

```sh
bun run publish-db --username <you> --password '<password>' [--answers-of <old username>] --upload
```

It builds `techstudy-srs.db` from `.db` with SRS running in-process, stops if any row fails, prepares the file for `turso db import`, then (after you type the database name to confirm) replaces the Turso database `techstudy-srs` and prints the URL and a new token for Vercel. Without `--upload` it only builds the file. `OPAQUE_SERVER_SETUP` in `.env` must be Vercel's value, since the account is created here.
