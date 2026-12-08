# One-off tools for deploy/sqld/setup.sh: Bun, the Turso CLI and the Vercel CLI.
# Used only during setup; nothing from this image runs afterwards.
FROM oven/bun:1
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && curl -sSfL https://get.tur.so/install.sh | bash \
 && bun add -g vercel
ENV PATH=/root/.turso:/root/.bun/bin:$PATH
