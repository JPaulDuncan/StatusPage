import { query, queryOne } from '@/db/client';
import { env } from '@/lib/env';

/**
 * Fixed-window rate limiting.
 *
 * Two backends. `memory` is a Map in the process -- exact, free, and correct
 * only while there is one process. `database` is a single upsert against
 * `rate_limit_counters` and is the default, because the target deployments
 * (Vercel, a replicated container) run many processes and a per-process limiter
 * there multiplies the real limit by the replica count without telling anyone.
 *
 * Fixed windows admit a burst of up to 2x the limit across a window boundary.
 * That is an accepted tradeoff: these limits exist to blunt credential stuffing
 * and scraping, not to meter billing.
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSeconds: number;
  resetAt: Date;
}

export interface RateLimitRule {
  /** Logical bucket name, e.g. 'login' or 'api-write'. */
  bucket: string;
  limit: number;
  windowSeconds: number;
  /**
   * Ceiling applied when the caller cannot be attributed at all -- no
   * credential, and no trusted proxy configured to tell us the client address.
   *
   * Without this, every unattributable request lands in one bucket and the
   * per-client limit silently becomes a global one. For login that would mean
   * any stranger could lock out every operator by burning the budget, which is
   * a worse outcome than the credential stuffing the limit was meant to stop.
   * So the shared ceiling is deliberately loose, and the tight per-identity
   * limits (per email address, per API key) do the real work.
   *
   * Undefined means "do not limit unattributable callers in this bucket" --
   * used only where the endpoint is cacheable and cheap.
   */
  unattributedLimit?: number;
}

export const RATE_LIMITS = {
  /** Password authentication: the tightest budget in the app. */
  login: { bucket: 'login', limit: 10, windowSeconds: 900, unattributedLimit: 300 },
  /** Per-credential API budget. */
  apiRead: { bucket: 'api-read', limit: 600, windowSeconds: 60 },
  apiWrite: { bucket: 'api-write', limit: 60, windowSeconds: 60 },
  /**
   * Anonymous public endpoints, keyed by IP. No shared ceiling: these responses
   * are cacheable for 15 seconds, so the cost of serving them at volume belongs
   * to the CDN rather than to a counter that would throttle every visitor
   * behind one unknown address.
   */
  publicRead: { bucket: 'public-read', limit: 300, windowSeconds: 60 },
  /** Subscription signup: abused to send mail on someone else's behalf. */
  subscribe: { bucket: 'subscribe', limit: 5, windowSeconds: 3600, unattributedLimit: 100 },
  /**
   * Confirming and unsubscribing get their own, far looser budget. They send no
   * mail, they are reached by clicking a link, and a whole office behind one NAT
   * address must never find that a colleague's signups have used up their
   * ability to unsubscribe.
   */
  subscriptionManage: { bucket: 'subscription-manage', limit: 60, windowSeconds: 3600, unattributedLimit: 2000 },
} as const satisfies Record<string, RateLimitRule>;

const memory = new Map<string, { count: number; resetAt: number }>();

export async function rateLimit(rule: RateLimitRule, identity: string | null): Promise<RateLimitResult> {
  if (identity === null) {
    warnUnattributedOnce();
    if (rule.unattributedLimit === undefined) return unlimited(rule);
    // Everything unattributable shares one loose bucket. See the field comment
    // on `unattributedLimit` for why it is loose rather than tight.
    const shared: RateLimitRule = { ...rule, limit: rule.unattributedLimit };
    return apply(`${rule.bucket}:unattributed`, shared);
  }
  return apply(`${rule.bucket}:${identity}`, rule);
}

function apply(key: string, rule: RateLimitRule): Promise<RateLimitResult> | RateLimitResult {
  return env().RATE_LIMIT_BACKEND === 'memory' ? memoryLimit(key, rule) : databaseLimit(key, rule);
}

function unlimited(rule: RateLimitRule): RateLimitResult {
  const resetAt = new Date(Date.now() + rule.windowSeconds * 1000);
  return { allowed: true, remaining: rule.limit, limit: rule.limit, retryAfterSeconds: 1, resetAt };
}

let warned = false;

/**
 * Says so, once, when per-client limiting is not actually in effect. A rate
 * limiter that quietly does nothing is worse than no rate limiter, because
 * everyone assumes it is working.
 */
function warnUnattributedOnce(): void {
  if (warned) return;
  warned = true;
  console.warn(
    '[ratelimit] a request could not be attributed to a client address or credential. ' +
      'Per-client limits are not in effect for such requests; set TRUSTED_PROXY_HOPS to match ' +
      'the number of proxies in front of this deployment.',
  );
}

function memoryLimit(key: string, rule: RateLimitRule): RateLimitResult {
  const now = Date.now();
  const windowMs = rule.windowSeconds * 1000;
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    const resetAt = now + windowMs;
    memory.set(key, { count: 1, resetAt });
    if (memory.size > 10_000) evictExpired(now);
    return ok(rule, 1, new Date(resetAt));
  }
  entry.count += 1;
  return ok(rule, entry.count, new Date(entry.resetAt));
}

function evictExpired(now: number): void {
  for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
}

async function databaseLimit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  try {
    const row = await queryOne<{ count: number; expires_at: Date }>(
      `INSERT INTO rate_limit_counters (key, count, window_started_at, expires_at)
            VALUES ($1, 1, now(), now() + ($2 || ' seconds')::interval)
       ON CONFLICT (key) DO UPDATE
             SET count = CASE WHEN rate_limit_counters.expires_at <= now() THEN 1
                              ELSE rate_limit_counters.count + 1 END,
                 window_started_at = CASE WHEN rate_limit_counters.expires_at <= now() THEN now()
                                          ELSE rate_limit_counters.window_started_at END,
                 expires_at = CASE WHEN rate_limit_counters.expires_at <= now()
                                   THEN now() + ($2 || ' seconds')::interval
                                   ELSE rate_limit_counters.expires_at END
         RETURNING count, expires_at`,
      [key, String(rule.windowSeconds)],
    );
    if (!row) return ok(rule, 1, new Date(Date.now() + rule.windowSeconds * 1000));
    return ok(rule, row.count, row.expires_at);
  } catch (err) {
    // The database is the limiter's dependency, not the request's. Degrade to
    // the in-process limiter rather than failing open completely.
    console.error('[ratelimit] database backend unavailable, falling back to memory', {
      message: err instanceof Error ? err.message : 'unknown',
    });
    return memoryLimit(key, rule);
  }
}

function ok(rule: RateLimitRule, count: number, resetAt: Date): RateLimitResult {
  const remaining = Math.max(0, rule.limit - count);
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
  return { allowed: count <= rule.limit, remaining, limit: rule.limit, retryAfterSeconds, resetAt };
}

/** Called from the maintenance job; keeps the counter table from growing without bound. */
export async function pruneRateLimitCounters(): Promise<number> {
  const rows = await query(`DELETE FROM rate_limit_counters WHERE expires_at < now() - interval '1 hour' RETURNING key`);
  return rows.length;
}

/** Test-only. */
export function __resetMemoryLimiter(): void {
  memory.clear();
}
