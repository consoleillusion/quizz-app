feat!: read and write through the Rust srs server over HTTPS

The site no longer runs an SRS server of its own. Server-rendered pages
read the API at PUBLIC_SRS_URL with fetch, and the browser's SRS client
talks to the same address directly. The /api route is gone.

BREAKING CHANGE: PUBLIC_SRS_URL must be set at build time, and the SRS
server (deploy/srs) must allow the site's origin in SRS_CORS_ORIGINS.
SRS_DATABASE_URL, SRS_DATABASE_TOKEN and OPAQUE_SERVER_SETUP are no
longer read by the site.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

