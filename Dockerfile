# The base image by the digest of its multi-arch index (linux/amd64, linux/arm64), so a build is the same everywhere.
# Dependabot moves it (.github/dependabot.yml).
FROM oven/bun:1-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY web/package.json web/bun.lock ./web/
RUN bun install --frozen-lockfile && bun install --cwd web --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src
COPY ui ./ui
COPY web ./web
COPY scripts ./scripts
COPY public ./public
COPY deploy ./deploy

RUN bun run build:relay && bun run build:ui && bun run --cwd web build

FROM oven/bun:1-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
COPY --from=builder /app/public ./public
COPY --from=builder /app/src/domains/relay-script.gen.ts ./src/domains/relay-script.gen.ts

# Only the database directory is the server's to write: the code stays root's, and the root filesystem may be read-only.
RUN mkdir -p /data && chown bun:bun /data
USER bun

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["bun", "src/server/index.ts"]
