import { z } from 'zod';

/**
 * Environment parsing.
 *
 * Two rules drive the shape of this file:
 *  1. Fail closed. A missing or malformed secret raises at first use rather
 *     than silently degrading to an insecure default. The one exception is
 *     `NODE_ENV=development`, where ephemeral defaults are generated so a
 *     fresh clone runs without ceremony -- and a warning is printed.
 *  2. Parse lazily. Next.js evaluates modules during `next build`, where the
 *     production secrets are legitimately absent. Throwing at import time
 *     would make the image unbuildable.
 */

const base64Key = z
  .string()
  .refine((v) => {
    try {
      return Buffer.from(v, 'base64').length >= 32;
    } catch {
      return false;
    }
  }, 'must be at least 32 bytes of base64-encoded random data');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(['require', 'disable', 'no-verify']).default('disable'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

  /** Absolute public origin, e.g. https://status.example.com. Used for links,
   *  cookie flags, and same-origin checks. */
  APP_URL: z.string().url(),

  /** Master key. All other keys are derived from it via HKDF so that operators
   *  rotate one value, not five. */
  SECRET_KEY: base64Key,

  SESSION_IDLE_TTL_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(120),
  SESSION_ABSOLUTE_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(24),

  /** Number of proxy hops in front of the app whose X-Forwarded-For entries are
   *  trustworthy. 0 means "ignore the header entirely". Guessing here is how
   *  rate limiters get bypassed by a spoofed XFF. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

  /**
   * Where rate-limit counters live. All three run the same algorithm; see
   * security/ratelimit.ts. `redis` needs REDIS_URL and falls back to
   * `database` if Redis is unreachable.
   */
  RATE_LIMIT_BACKEND: z.enum(['memory', 'database', 'redis']).default('database'),

  /** redis:// or rediss:// . TLS is not optional across a network boundary:
   *  Redis authenticates with a password sent in the clear. */
  REDIS_URL: z
    .string()
    .refine((v) => v.startsWith('redis://') || v.startsWith('rediss://'), 'must be a redis:// or rediss:// URL')
    .optional(),
  REDIS_TLS_REJECT_UNAUTHORIZED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v !== 'false'),

  EMAIL_PROVIDER: z.enum(['console', 'http']).default('console'),
  EMAIL_FROM: z.string().default('status@example.com'),
  EMAIL_API_URL: z.string().url().optional(),
  EMAIL_API_KEY: z.string().optional(),

  /** Webhook subscriber endpoints are validated against the SSRF guard. Only
   *  enable for a deployment whose internal network is not sensitive. */
  ALLOW_PRIVATE_WEBHOOK_TARGETS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /** Optional CIDR allowlist restricting /admin and the write API. */
  ADMIN_IP_ALLOWLIST: z.string().optional(),

  /** Shared secret required by POST /api/v1/jobs/* (notification drain, etc.). */
  JOB_TOKEN: z.string().min(24).optional(),

  /**
   * Require every operator to hold a second factor. When true, an account
   * without TOTP enrolled can sign in and reach the enrolment screen and
   * nothing else -- so turning it on does not lock out the people who have not
   * enrolled yet, it just stops them doing anything until they do.
   */
  REQUIRE_MFA: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /** Issuer shown in an authenticator app next to the account name. */
  MFA_ISSUER: z.string().min(1).max(64).default('StatusPage'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

function developmentFallbacks(raw: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (raw.NODE_ENV === 'production') return raw;
  const filled = { ...raw };
  if (!filled.SECRET_KEY) {
    // Deterministic so that sessions survive a dev-server restart, and obviously
    // worthless so that nobody mistakes it for a production value.
    filled.SECRET_KEY = Buffer.alloc(32, 'insecure-development-key').toString('base64');
    console.warn('[env] SECRET_KEY unset - using a well-known development key. Never do this in production.');
  }
  if (!filled.APP_URL) filled.APP_URL = 'http://localhost:3000';
  if (!filled.DATABASE_URL) filled.DATABASE_URL = 'postgres://statuspage:statuspage@localhost:5432/statuspage';
  return filled;
}

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(developmentFallbacks(process.env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** Test-only hook. */
export function resetEnvCache(): void {
  cached = null;
}
