import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';

/**
 * Key separation.
 *
 * One operator-supplied master key (`SECRET_KEY`) is expanded with HKDF into
 * per-purpose subkeys. Reusing a single raw key for session tokens, unsubscribe
 * links and webhook-secret encryption would mean a flaw in any one of them
 * compromises the others; distinct `info` strings make them independent.
 */
export type KeyPurpose =
  | 'session-token'
  | 'api-key'
  | 'unsubscribe'
  | 'confirmation'
  | 'csrf'
  | 'ip-pepper'
  | 'secret-encryption';

const cache = new Map<KeyPurpose, Buffer>();

export function derivedKey(purpose: KeyPurpose): Buffer {
  const hit = cache.get(purpose);
  if (hit) return hit;
  const master = Buffer.from(env().SECRET_KEY, 'base64');
  const key = Buffer.from(hkdfSync('sha256', master, Buffer.from('statuspage.v1'), Buffer.from(purpose), 32));
  cache.set(purpose, key);
  return key;
}

/**
 * Keyed digest used wherever a value must be looked up by equality but must not
 * be recoverable from the database (session tokens, API-key secrets,
 * unsubscribe tokens). These inputs are already high-entropy random strings, so
 * a fast keyed hash is the right primitive -- a slow KDF buys nothing against
 * a 128-bit random preimage and would add latency to every request.
 */
export function keyedHash(purpose: KeyPurpose, value: string): string {
  return createHmac('sha256', derivedKey(purpose)).update(value, 'utf8').digest('base64url');
}

/** Length-independent constant-time comparison of two strings. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  // Hash first so that unequal lengths do not short-circuit and leak length.
  const ah = createHmac('sha256', derivedKey('csrf')).update(ab).digest();
  const bh = createHmac('sha256', derivedKey('csrf')).update(bb).digest();
  return timingSafeEqual(ah, bh);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Stable pseudonymous IP identifier for audit rows and rate-limit keys. */
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHmac('sha256', derivedKey('ip-pepper')).update(ip).digest('base64url').slice(0, 22);
}
