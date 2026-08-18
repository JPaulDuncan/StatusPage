import { createHmac, randomBytes } from 'node:crypto';
import { env } from '@/lib/env';
import { safeEqual } from './keys';

/**
 * CSRF defence in two independent layers.
 *
 * Layer 1 -- origin checking (`isSameOriginRequest`). A cross-site form post
 * either carries a foreign `Origin` or, on modern browsers, `Sec-Fetch-Site:
 * cross-site`. This is the cheap check and it catches essentially everything.
 *
 * Layer 2 -- a session-bound token (`issueCsrfToken` / `verifyCsrfToken`).
 * Signed with the per-session secret, so a token minted for one session is
 * useless in another; that closes the hole in naive double-submit schemes where
 * an attacker who can set cookies also controls both halves of the pair.
 *
 * Both must pass for any cookie-authenticated mutation.
 */

const TOKEN_TTL_MS = 4 * 3_600_000;

export function issueCsrfToken(csrfSecret: string): string {
  const nonce = randomBytes(16).toString('base64url');
  const issued = Date.now().toString(36);
  const mac = sign(csrfSecret, `${nonce}.${issued}`);
  return `${nonce}.${issued}.${mac}`;
}

export function verifyCsrfToken(csrfSecret: string, token: string | null | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [nonce, issued, mac] = parts as [string, string, string];
  if (!safeEqual(mac, sign(csrfSecret, `${nonce}.${issued}`))) return false;
  const issuedAt = Number.parseInt(issued, 36);
  if (!Number.isFinite(issuedAt)) return false;
  return Date.now() - issuedAt < TOKEN_TTL_MS;
}

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

/**
 * Rejects a request whose Origin (or Referer, for older clients) is not our own
 * public origin. Requests with no origin information at all are treated as
 * non-browser callers and allowed through -- they are, by construction, not
 * riding a cookie the browser attached automatically. Cookie-authenticated
 * routes still require the token above, so this is not the only gate.
 */
export function isSameOriginRequest(request: Request): boolean {
  const expected = new URL(env().APP_URL).origin;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;

  const origin = request.headers.get('origin');
  if (origin) return safeOrigin(origin) === expected;

  const referer = request.headers.get('referer');
  if (referer) return safeOrigin(referer) === expected;

  return true;
}

function safeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
