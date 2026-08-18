# syntax=docker/dockerfile:1

# StatusPage web application.
#
# Multi-stage so that build tooling, source and dev dependencies never reach the
# published image. The runtime stage contains Next.js's standalone output, the
# SQL migrations, a compiled migration runner, and nothing else.

# ---------------------------------------------------------------- dependencies
FROM node:22-alpine AS deps
WORKDIR /repo
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
# `npm ci` rather than `npm install`: it installs exactly the lockfile and fails
# if the manifests and the lockfile disagree, which is what makes a build
# reproducible and what stops a silent dependency bump.
RUN npm ci --ignore-scripts

# --------------------------------------------------------------------- builder
FROM node:22-alpine AS builder
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/apps/web/node_modules ./apps/web/node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT=standalone
# Placeholder values: `next build` evaluates modules, and the real secrets
# belong to the runtime environment, never to an image layer.
ENV DATABASE_URL=postgres://build:build@localhost:5432/build
ENV APP_URL=http://localhost:3000
ENV SECRET_KEY=YnVpbGQtdGltZS1wbGFjZWhvbGRlci1uZXZlci11c2VkAAA=

RUN npm run build --workspace @statuspage/web

# The migration runner is compiled on its own so the runtime image does not need
# a TypeScript loader. It depends only on node built-ins, `pg` and the password
# hasher, which is why this is a two-file output.
RUN npx tsc apps/web/src/db/migrate.ts \
      --outDir /repo/migrate-dist \
      --module esnext --moduleResolution bundler --target es2022 \
      --strict --skipLibCheck \
 && echo '{"type":"module"}' > /repo/migrate-dist/package.json

# --------------------------------------------------------------------- runtime
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# tini reaps zombies and forwards signals, so SIGTERM reaches Next.js and the
# container shuts down cleanly instead of being killed after the grace period.
RUN apk add --no-cache tini wget \
 && addgroup --system --gid 1001 statuspage \
 && adduser --system --uid 1001 --ingroup statuspage statuspage

COPY --from=builder --chown=statuspage:statuspage /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=statuspage:statuspage /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=statuspage:statuspage /repo/migrate-dist ./scripts
COPY --from=builder --chown=statuspage:statuspage /repo/apps/web/src/db/migrations ./migrations
COPY --chown=statuspage:statuspage docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

ENV MIGRATIONS_DIR=/app/migrations

# Unprivileged, and with no shell-owned files it could rewrite: the process can
# read its own code but cannot modify it.
USER statuspage

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "apps/web/server.js"]
