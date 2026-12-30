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

`srs:init` and `srs:serve` run the `srs` program, which the `srs` package from GitHub doesn't include: set `SRS_BINARY` to one you built (`cargo build --release -p srs-server` in an srs checkout gives `target/release/srs`).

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
