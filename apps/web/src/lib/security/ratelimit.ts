import type { Redis } from 'ioredis';
import { query, transaction } from '@/db/client';
import { env } from '@/lib/env';
import { redisConfigured, redisReadyOrThrow } from '@/lib/redis';
import { evaluate, type WindowState } from './sliding-window';

/**
 * Rate limiting.
 *
 * Three interchangeable backends running the *same* sliding-window algorithm
 * (see sliding-window.ts), so the choice is about where counters live rather
 * than about how strict the limit is:
 *
 *   redis     Atomic, shared across replicas, and the cheapest per check.
 *             The whole decision runs inside one Lua script, so two instances
 *             cannot interleave a read-modify-write and both let a request
 *             through.
 *   database  Shared across replicas with no extra infrastructure. One upsert
 *             per check, serialised by the row lock.
 *   memory    A Map in the process. Exact, free, and correct only while there
 *             is exactly one process -- on Vercel or a replicated container it
 *             silently multiplies every limit by the instance count.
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
  /** Second-factor verification, kept tighter than the password step: a
   *  six-digit code is a far smaller search space than a passphrase. */
  mfa: { bucket: 'mfa', limit: 5, windowSeconds: 300, unattributedLimit: 100 },
  /** Failed API-key presentations, keyed by the token's public prefix. */
  apiKeyFailure: { bucket: 'api-key-failure', limit: 20, windowSeconds: 300, unattributedLimit: 500 },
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

export async function rateLimit(rule: RateLimitRule, identity: string | null): Promise<RateLimitResult> {
  if (identity === null) {
    warnUnattributedOnce();
    if (rule.unattributedLimit === undefined) return unlimited(rule);
    // Everything unattributable shares one loose bucket. See the field comment
    // on `unattributedLimit` for why it is loose rather than tight.
    return consume(`${rule.bucket}:unattributed`, { ...rule, limit: rule.unattributedLimit });
  }
  return consume(`${rule.bucket}:${identity}`, rule);
}

async function consume(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  const backend = env().RATE_LIMIT_BACKEND;

  if (backend === 'redis' && redisConfigured()) {
    try {
      return await redisLimit(key, rule);
    } catch (err) {
      // Degrade rather than fail open completely. The database limiter is
      // shared across replicas too, so this is a slowdown, not a hole -- but it
      // is still an incident, so say so.
      logBackendFailure('redis', err);
    }
  }

  if (backend !== 'memory') {
    try {
      return await databaseLimit(key, rule);
    } catch (err) {
      logBackendFailure('database', err);
    }
  }

  return memoryLimit(key, rule);
}

// ------------------------------------------------------------------- redis

/**
 * The whole decision in one script, so the read-modify-write is atomic and the
 * clock is Redis's rather than each instance's -- eight app servers with eight
 * slightly different ideas of "now" would each roll the window at a different
 * moment.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])

local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data = redis.call('HMGET', key, 's', 'c', 'p')
local startedAt = tonumber(data[1])
local count = tonumber(data[2]) or 0
local previous = tonumber(data[3]) or 0

if not startedAt then
  startedAt = now
  count = 0
  previous = 0
else
  local age = now - startedAt
  if age >= windowMs * 2 or age < 0 then
    startedAt = now
    count = 0
    previous = 0
  elseif age >= windowMs then
    startedAt = startedAt + math.floor(age / windowMs) * windowMs
    previous = count
    count = 0
  end
end

local elapsed = now - startedAt
local weight = (windowMs - elapsed) / windowMs
if weight < 0 then weight = 0 end
local resetAt = startedAt + windowMs

local allowed = 0
local remaining = 0
local retry = 0

if (previous * weight + count) + 1 > limit then
  retry = math.ceil((resetAt - now) / 1000)
  if retry < 1 then retry = 1 end
else
  allowed = 1
  count = count + 1
  remaining = math.floor(limit - (previous * weight + count))
  if remaining < 0 then remaining = 0 end
end

redis.call('HSET', key, 's', startedAt, 'c', count, 'p', previous)
redis.call('PEXPIRE', key, windowMs * 2)
return { allowed, remaining, retry, resetAt }
`;

interface ScriptedRedis extends Redis {
  statuspageSlidingWindow(key: string, windowMs: string, limit: string): Promise<[number, number, number, number]>;
}

function scripted(client: Redis): ScriptedRedis {
  const withCommand = client as ScriptedRedis;
  if (!withCommand.statuspageSlidingWindow) {
    // defineCommand uses EVALSHA and falls back to EVAL on a cache miss, so a
    // restarted Redis does not start failing every check.
    client.defineCommand('statuspageSlidingWindow', { numberOfKeys: 1, lua: SLIDING_WINDOW_LUA });
  }
  return withCommand;
}

async function redisLimit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  const client = await redisReadyOrThrow();

  const windowMs = rule.windowSeconds * 1000;
  const [allowed, remaining, retry, resetAt] = await scripted(client).statuspageSlidingWindow(
    `rl:${key}`,
    String(windowMs),
    String(rule.limit),
  );

  return {
    allowed: allowed === 1,
    remaining,
    limit: rule.limit,
    retryAfterSeconds: Math.max(1, retry),
    resetAt: new Date(resetAt),
  };
}

// ---------------------------------------------------------------- database

async function databaseLimit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  const windowMs = rule.windowSeconds * 1000;

  // The read and the write have to be one atomic step, or two replicas can both
  // observe the same count and both decide there is room. `FOR UPDATE` inside a
  // transaction serialises them on the row; an upsert followed by a separate
  // UPDATE would not, because the statement-level lock is released in between.
  const decision = await transaction(async (tx) => {
    await tx.query(
      `INSERT INTO rate_limit_counters (key, count, prev_count, window_started_at, expires_at)
            VALUES ($1, 0, 0, now(), now() + ($2 || ' milliseconds')::interval * 2)
       ON CONFLICT (key) DO NOTHING`,
      [key, String(windowMs)],
    );

    const { rows } = await tx.query<{ window_started_at: Date; count: number; prev_count: number }>(
      `SELECT window_started_at, count, prev_count FROM rate_limit_counters WHERE key = $1 FOR UPDATE`,
      [key],
    );
    const row = rows[0];
    const state: WindowState | null = row
      ? { startedAt: row.window_started_at.getTime(), count: row.count, previous: row.prev_count }
      : null;

    const result = evaluate(state, Date.now(), windowMs, rule.limit);

    await tx.query(
      `UPDATE rate_limit_counters
          SET window_started_at = to_timestamp($2::bigint / 1000.0),
              count = $3,
              prev_count = $4,
              expires_at = now() + ($5 || ' milliseconds')::interval * 2
        WHERE key = $1`,
      [key, String(result.state.startedAt), result.state.count, result.state.previous, String(windowMs)],
    );

    return result;
  });

  return {
    allowed: decision.allowed,
    remaining: decision.remaining,
    limit: rule.limit,
    retryAfterSeconds: Math.max(1, decision.retryAfterSeconds),
    resetAt: new Date(decision.resetAt),
  };
}

// ------------------------------------------------------------------ memory

const memory = new Map<string, WindowState>();

function memoryLimit(key: string, rule: RateLimitRule): RateLimitResult {
  const windowMs = rule.windowSeconds * 1000;
  const now = Date.now();
  const decision = evaluate(memory.get(key) ?? null, now, windowMs, rule.limit);
  memory.set(key, decision.state);

  if (memory.size > 10_000) {
    for (const [k, v] of memory) if (now - v.startedAt > windowMs * 2) memory.delete(k);
  }

  return {
    allowed: decision.allowed,
    remaining: decision.remaining,
    limit: rule.limit,
    retryAfterSeconds: Math.max(1, decision.retryAfterSeconds),
    resetAt: new Date(decision.resetAt),
  };
}

// ------------------------------------------------------------------ shared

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

const backendFailureLoggedAt = new Map<string, number>();

function logBackendFailure(backend: string, err: unknown): void {
  const last = backendFailureLoggedAt.get(backend) ?? 0;
  if (Date.now() - last < 60_000) return;
  backendFailureLoggedAt.set(backend, Date.now());
  console.error(`[ratelimit] ${backend} backend unavailable, degrading to the next one`, {
    message: err instanceof Error ? err.message : 'unknown',
  });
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
