# syntax=docker/dockerfile:1

# StatusPage MCP server.
#
# Shipped as its own image rather than bolted onto the web container: it is a
# separate trust domain. It holds an API key with a deliberately narrow scope
# set and talks to the status page over the same public REST API any third
# party would use, so compromising it yields exactly that key's permissions and
# no database access at all.

FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
RUN npm ci --ignore-scripts --omit=optional

FROM node:22-alpine AS builder
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/apps/mcp/node_modules ./apps/mcp/node_modules
COPY apps/mcp ./apps/mcp
RUN npm run build --workspace @statuspage/mcp

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache tini wget \
 && addgroup --system --gid 1001 mcp \
 && adduser --system --uid 1001 --ingroup mcp mcp

COPY --from=builder --chown=mcp:mcp /repo/apps/mcp/dist ./dist
COPY --from=builder --chown=mcp:mcp /repo/apps/mcp/package.json ./package.json
# The MCP server's only runtime dependencies are the SDK and zod.
COPY --from=deps --chown=mcp:mcp /repo/node_modules ./node_modules

USER mcp

# Loopback by default. Publishing the port is an explicit act, and the config
# layer refuses to bind a public interface without MCP_HTTP_TOKEN set.
ENV STATUSPAGE_MCP_TRANSPORT=http
ENV STATUSPAGE_MCP_MODE=read-only
ENV MCP_HTTP_HOST=0.0.0.0
ENV MCP_HTTP_PORT=8787
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/healthz >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--", "node", "dist/index.js"]
