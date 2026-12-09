# One-off tools for deploy/srs/setup.sh: Bun (copying the data, reading JSON) and the Vercel CLI.
# Used only during setup; nothing from this image runs afterwards.
FROM docker.io/oven/bun:1
RUN bun add -g vercel
ENV PATH=/root/.bun/bin:$PATH
