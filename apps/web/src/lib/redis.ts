import Redis, { type RedisOptions } from 'ioredis';
import { env } from '@/lib/env';

/**
 * Optional Redis connection, used by the rate limiter.
 *
 * Redis is a dependency of a *control*, not of the request path, so the
 * settings here are chosen to make a Redis outage loud and survivable rather
 * than silently fatal:
 *
 *  - `enableOfflineQueue: false` makes commands fail immediately when the
 *    connection is down instead of queueing until they time out. A rate-limit
 *    check that hangs for 30 seconds is worse than one that fails fast and lets
 *    the caller fall back.
 *  - Retries are capped and backed off, so a dead Redis does not turn into a
 *    reconnect storm against whatever is left of it.
 *  - `rediss://` selects TLS. Redis speaks a plaintext protocol with a
 *    password sent in the clear, so anything crossing a network boundary needs
 *    it.
 */

declare global {
  // eslint-disable-next-line no-var
  var __statuspageRedis: Redis | undefined;
}

let unavailableSince: number | null = null;

function options(url: string): RedisOptions {
  const secure = url.startsWith('rediss://');
  return {
    lazyConnect: false,
    enableOfflineQueue: false,
    enableReadyCheck: true,
    connectTimeout: 3_000,
    commandTimeout: 1_000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
    // ioredis defaults to no certificate verification for `rediss://` in some
    // configurations; be explicit that the certificate must check out.
    ...(secure ? { tls: { rejectUnauthorized: env().REDIS_TLS_REJECT_UNAUTHORIZED } } : {}),
  };
}

export function redis(): Redis | null {
  const url = env().REDIS_URL;
  if (!url) return null;

  if (!globalThis.__statuspageRedis) {
    const client = new Redis(url, options(url));
    client.on('error', (err) => {
      // Log once per outage rather than per failed command: a disconnected
      // client emits an error for every attempt and would otherwise bury
      // everything else in the log.
      if (unavailableSince === null) {
        unavailableSince = Date.now();
        console.error('[redis] connection error', { message: err.message });
      }
    });
    client.on('ready', () => {
      if (unavailableSince !== null) {
        console.info('[redis] recovered', { downForMs: Date.now() - unavailableSince });
        unavailableSince = null;
      }
    });
    globalThis.__statuspageRedis = client;
  }
  return globalThis.__statuspageRedis;
}

/**
 * Resolves once the connection is usable, or rejects when it is clearly not.
 *
 * `enableOfflineQueue: false` means a command issued before the handshake
 * completes fails immediately. That is the behaviour we want during an outage,
 * but on a cold start it would make the very first request of every serverless
 * invocation miss Redis and fall back -- which on a platform that starts a
 * fresh instance per request means Redis is effectively never used. So the
 * first caller waits, briefly, and only then gives up.
 */
export async function redisReadyOrThrow(timeoutMs = 1_000): Promise<Redis> {
  const client = redis();
  if (!client) throw new Error('redis is not configured');
  if (client.status === 'ready') return client;
  if (client.status === 'end') throw new Error('redis connection is closed');

  await new Promise<void>((resolve, reject) => {
    const settle = (fn: () => void) => {
      clearTimeout(timer);
      client.off('ready', onReady);
      client.off('error', onError);
      fn();
    };
    const onReady = () => settle(resolve);
    const onError = (err: Error) => settle(() => reject(err));
    const timer = setTimeout(
      () => settle(() => reject(new Error(`redis was not ready within ${timeoutMs}ms`))),
      timeoutMs,
    );

    client.once('ready', onReady);
    client.once('error', onError);
  });

  return client;
}

export function redisConfigured(): boolean {
  return Boolean(env().REDIS_URL);
}

/** True when a client exists and has completed its handshake. */
export function redisReady(): boolean {
  const client = globalThis.__statuspageRedis;
  return client?.status === 'ready';
}

export async function redisPing(): Promise<boolean> {
  const client = redis();
  if (!client) return false;
  try {
    return (await client.ping()) === 'PONG';
  } catch {
    return false;
  }
}

/** Test-only. */
export async function closeRedis(): Promise<void> {
  const client = globalThis.__statuspageRedis;
  globalThis.__statuspageRedis = undefined;
  if (client) await client.quit().catch(() => {});
}
