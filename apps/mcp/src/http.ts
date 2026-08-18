import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Config } from './config.js';

/**
 * Streamable HTTP transport, for running the MCP server as a hosted container
 * rather than as a stdio subprocess.
 *
 * A network-reachable MCP endpoint is a remote control for the status page, so
 * this file is mostly gate rather than plumbing:
 *
 *  - **Bearer auth.** Every request must present MCP_HTTP_TOKEN, compared in
 *    constant time. The config layer refuses to start an HTTP transport without
 *    one, and refuses to bind a non-loopback interface without one.
 *  - **Origin validation.** The MCP specification calls this out explicitly:
 *    without it, a web page the user visits can reach a localhost MCP server
 *    via DNS rebinding and drive it with the user's own credentials. Requests
 *    carrying a browser `Origin` are rejected unless the origin is allowlisted.
 *  - **Per-token rate limiting**, so a leaked token cannot be used to hammer
 *    the upstream status page.
 *  - **Body size cap**, checked while reading rather than after.
 *  - **Session isolation.** Each initialise creates its own transport with its
 *    own id; sessions never share state.
 */

const MAX_BODY_BYTES = 512 * 1024;
const SESSION_IDLE_MS = 30 * 60_000;

interface Session {
  transport: StreamableHTTPServerTransport;
  lastSeen: number;
}

export interface HttpServerHandle {
  close: () => Promise<void>;
  port: number;
}

export async function startHttpTransport(
  config: Config,
  createMcpServer: () => Promise<McpServer>,
): Promise<HttpServerHandle> {
  const sessions = new Map<string, Session>();
  const rate = new Map<string, { count: number; resetAt: number }>();

  const httpServer = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      console.error('[mcp-http] unhandled request error', { message: err instanceof Error ? err.message : 'unknown' });
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (url.pathname === '/healthz') {
      sendJson(res, 200, { status: 'ok', sessions: sessions.size });
      return;
    }
    if (url.pathname !== '/mcp') {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    if (!originAllowed(req, config)) {
      // Not a CORS response -- no Access-Control-Allow-Origin is ever sent, so
      // a browser could not read the body even if it got one.
      sendJson(res, 403, { error: 'origin_not_allowed' });
      return;
    }

    if (!authorized(req, config)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="statuspage-mcp"');
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if (!withinRateLimit(rate, req, config)) {
      res.setHeader('Retry-After', '60');
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }

    const sessionId = req.headers['mcp-session-id'];
    const existing = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;

    if (existing) {
      existing.lastSeen = Date.now();
      await existing.transport.handleRequest(req, res, await readBody(req, res));
      return;
    }

    if (typeof sessionId === 'string') {
      sendJson(res, 404, { error: 'unknown_session' });
      return;
    }

    // No session yet: this must be an `initialize`. A fresh McpServer per
    // session keeps one client's tool registration and state away from another's.
    const body = await readBody(req, res);
    if (body === undefined) return;

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, { transport, lastSeen: Date.now() });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };

    const server = await createMcpServer();
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  // Reap idle sessions so an abandoned client cannot pin memory indefinitely.
  const reaper = setInterval(() => {
    const cutoff = Date.now() - SESSION_IDLE_MS;
    for (const [id, session] of sessions) {
      if (session.lastSeen < cutoff) {
        void session.transport.close().catch(() => {});
        sessions.delete(id);
      }
    }
  }, 60_000);
  reaper.unref();

  await new Promise<void>((resolve) => {
    httpServer.listen(config.MCP_HTTP_PORT, config.MCP_HTTP_HOST, resolve);
  });

  return {
    port: config.MCP_HTTP_PORT,
    close: async () => {
      clearInterval(reaper);
      for (const session of sessions.values()) await session.transport.close().catch(() => {});
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

function originAllowed(req: IncomingMessage, config: Config): boolean {
  const origin = req.headers.origin;
  // A non-browser client (the normal case for MCP) sends no Origin at all.
  if (!origin) return true;
  return config.allowedOrigins.includes(origin);
}

function authorized(req: IncomingMessage, config: Config): boolean {
  const expected = config.MCP_HTTP_TOKEN;
  if (!expected) return false;
  const header = req.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  const presented = match?.[1];
  if (!presented) return false;
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function withinRateLimit(
  store: Map<string, { count: number; resetAt: number }>,
  req: IncomingMessage,
  config: Config,
): boolean {
  // Keyed by the presented token, not by IP: the token is the identity that
  // matters here, and IP is unreliable behind a proxy we do not control.
  const header = req.headers.authorization ?? 'anonymous';
  const key = header.slice(-16);
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + 60_000 });
    if (store.size > 5_000) for (const [k, v] of store) if (v.resetAt <= now) store.delete(k);
    return true;
  }
  entry.count += 1;
  return entry.count <= config.MCP_RATE_LIMIT_PER_MINUTE;
}

async function readBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  if (req.method !== 'POST') return undefined;

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      sendJson(res, 413, { error: 'payload_too_large' });
      req.destroy();
      return undefined;
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    sendJson(res, 400, { error: 'invalid_json' });
    return undefined;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}
