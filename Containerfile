# quizz-app image: the site and SRS in one process, on a local SQLite file in /data.
# Build and run with Podman: see README, "Podman".
#
# Secrets (.env) are never copied into the image; pass them with --env-file.
# Run one container per database: the file is locked by the process that opens it.

FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Migrations are applied from here at start.
COPY .srs ./.srs

# SRS_TRUSTED_PROXY_HOPS=1 assumes Tailscale Funnel (or another single proxy) is the only way in.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4359 \
    SRS_DB_PATH=/data/srs.db \
    SRS_TRUSTED_PROXY_HOPS=1
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME ["/data"]
EXPOSE 4359

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT ?? 4359) + '/api/tag?page[size]=1').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "./dist/server/entry.mjs"]
