# Exam practice site

Astro + Svelte practice site for Cisco and other certification exams, served at techstudy.app. Questions, tags, accounts and answers live in SRS (the Standard Resource Server): the Rust `srs` program, run on its own and reached at `PUBLIC_SRS_URL` (see SRS server). The site runs on Bun, on Vercel.

## Routes

| Path | What it is |
|---|---|
| `/` | the exams (tags of type `exam`) with question and domain counts |
| `/exam/<name>` | one exam: 10 questions at a time, weighted towards the visitor's weakest domains |
| `/exam/<name>/questions` | JSON: `{questions: [[id, domain position], ...]}`; with `filter[id]=a,b,…` (at most 20), those questions rendered for the player |
| `/dashboard` | progress over time, drawn in the browser from the visitor's answers |
| `/session`, `/user` | log in and out, sign up |

Pages read SRS's JSON:API (`tag`, `question`, `answer`, accounts and sessions) at `PUBLIC_SRS_URL` (`src/lib/srs.ts`); the browser talks to the same address with the SRS client (`src/lib/account.ts`). OPAQUE runs in the browser, so passwords never reach the server; the session is a bearer token in localStorage. Answers are kept in the browser (IndexedDB) and, when signed in, synced to the account's `answer` rows (`src/lib/progress.ts`). Answers given before signing up move into the new account.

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
bun run srs:serve    # an SRS server on http://localhost:5734, on the local file srs.db
bun run dev          # in another terminal
```

`.env` for local development:

```sh
OPAQUE_SERVER_SETUP=...                      # from srs:init
SRS_TRANSPORT=bearer
DB_PATH=srs.db
SRS_CORS_ORIGINS=http://localhost:4321
PUBLIC_SRS_URL=http://localhost:5734
```

Copy the question bank from the authoring database (`.db`) into SRS with the site running:

```sh
bun run to-srs --from .db --server http://localhost:5734 --username <you> --password '<password>' [--answers-of <old username>]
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

## SRS server

The SRS server (the Rust `srs` program) runs on a machine of yours in a Podman pod, with a Tailscale sidecar that
publishes it with Funnel as `https://techstudy-api.<tailnet>.ts.net`. Its database is the embedded SQLite file in the
`srs-data` volume. The machine needs only Podman 5+ with Quadlet and systemd.

Run `deploy/srs/setup.sh`, then push to redeploy the site. It builds the server from source (`SRS_REF` in
`deploy/srs/srs.Containerfile`), moves the data and Tailscale identity from the sqld pod if there is one (it asks
before stopping it, and checks every table's row count), starts the `srs-pod` user service and sets `PUBLIC_SRS_URL` in
Vercel. Settings and tokens are kept in `~/.config/srs/`: `srs.env` holds `OPAQUE_SERVER_SETUP`, `SRS_TRANSPORT=bearer`,
`SRS_CORS_ORIGINS` (the site's origin; set `SITE_ORIGIN` for another) and `SRS_TRUSTED_PROXY_HOPS=1`.

After a schema change (`bun run srs:init`, commit `.srs/`), run `deploy/srs/setup.sh` again: it copies the new schema
files and migrations, and the server applies them when it restarts. It backs itself up daily into the `srs-backups`
volume. `vercel.json` runs the site's functions in Sydney, near the server.

## Vercel

Vercel builds pick the Vercel adapter (Bun runtime); local builds use the standalone Node adapter (`bun run build && bun run start`).

Set `PUBLIC_SRS_URL` in the Vercel project to the SRS server's address (`deploy/srs/setup.sh` sets it). It is read at build time, so redeploy after changing it.
