import { z } from 'zod';

/**
 * Configuration for the StatusPage MCP server.
 *
 * The server is a *client* of the StatusPage REST API, never of its database.
 * That is the central security decision in this package: an MCP server is
 * driven by a language model acting on text it did not author, so it gets the
 * same constrained, audited, scope-checked surface an outside integrator would
 * get -- not privileged access.
 */
const schema = z.object({
  /** Base URL of the StatusPage deployment, e.g. https://status.example.com */
  STATUSPAGE_URL: z.string().url(),

  /**
   * API key (spk_...). Its scopes decide which tools exist: the server calls
   * /api/v1/me at startup and advertises only the tools the key can actually
   * use.
   */
  STATUSPAGE_API_KEY: z.string().min(20).optional(),

  /**
   * Belt and braces on top of scopes. `read-only` suppresses every mutating
   * tool even when the key could perform it, which is the right default for an
   * agent that is mostly answering questions about status.
   */
  STATUSPAGE_MCP_MODE: z.enum(['read-only', 'read-write']).default('read-only'),

  /** 'stdio' for a desktop client; 'http' for a hosted deployment. */
  STATUSPAGE_MCP_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),

  MCP_HTTP_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Loopback by default: a hosted deployment binds 0.0.0.0 explicitly. */
  MCP_HTTP_HOST: z.string().default('127.0.0.1'),

  /**
   * Bearer token clients must present to the HTTP transport. Without it the
   * HTTP transport refuses to start -- an open MCP endpoint is an open remote
   * control for the status page.
   */
  MCP_HTTP_TOKEN: z.string().min(32).optional(),

  /**
   * Comma-separated Origin values allowed to reach the HTTP transport. Browser
   * origins are rejected unless listed: without this check, a page the user
   * visits can drive a localhost MCP server through DNS rebinding.
   */
  MCP_ALLOWED_ORIGINS: z.string().default(''),

  /** Per-token request budget for the HTTP transport. */
  MCP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(120),

  MCP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
});

export type Config = z.infer<typeof schema> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid MCP server configuration:\n${issues}`);
  }
  const config = parsed.data;

  if (config.STATUSPAGE_MCP_TRANSPORT === 'http' && !config.MCP_HTTP_TOKEN) {
    throw new Error('MCP_HTTP_TOKEN is required when STATUSPAGE_MCP_TRANSPORT=http.');
  }
  if (config.MCP_HTTP_HOST !== '127.0.0.1' && config.MCP_HTTP_HOST !== 'localhost' && !config.MCP_HTTP_TOKEN) {
    throw new Error('Binding the MCP server to a non-loopback interface requires MCP_HTTP_TOKEN.');
  }

  return {
    ...config,
    allowedOrigins: config.MCP_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  };
}
