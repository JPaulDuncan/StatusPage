import { cookies } from 'next/headers';
import { query, queryOne } from '@/db/client';
import { env, isProduction } from '@/lib/env';
import { newId } from '@/lib/ids';
import { keyedHash, randomToken } from '@/lib/security/keys';
import { ROLE_SCOPES, type Role, type Scope } from './scopes';

/**
 * Server-side sessions.
 *
 * The cookie holds a 256-bit random token and nothing else -- no user id, no
 * role, no signed claims. Authority lives in the database row, so revoking a
 * session (logout, password change, admin kill) takes effect on the very next
 * request. A stateless JWT would trade that for the ability to keep serving a
 * compromised session until it expires, which is the wrong trade for an
 * operator console.
 *
 * Two independent expiries are enforced: idle (rolling, refreshed on use) and
 * absolute (fixed at login, never extended).
 */

// The __Host- prefix is enforced by the browser: it requires Secure, Path=/ and
// forbids Domain, which blocks a subdomain from writing a session cookie for us.
export const SESSION_COOKIE = isProduction() ? '__Host-sp_session' : 'sp_session';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  scopes: Set<Scope>;
  sessionId: string;
  csrfSecret: string;
  /** Whether the account has an active second factor. */
  mfaEnrolled: boolean;
}

export async function createSession(input: {
  userId: string;
  ip: string | null;
  userAgent: string | null;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const id = newId('ses');
  const now = Date.now();
  const idleExpires = new Date(now + env().SESSION_IDLE_TTL_MINUTES * 60_000);
  const absoluteExpires = new Date(now + env().SESSION_ABSOLUTE_TTL_HOURS * 3_600_000);

  await query(
    `INSERT INTO sessions (id, user_id, token_hash, csrf_secret, ip, user_agent, absolute_expires_at, idle_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, input.userId, keyedHash('session-token', token), randomToken(24), input.ip, input.userAgent?.slice(0, 300) ?? null, absoluteExpires, idleExpires],
  );
  return { token, expiresAt: absoluteExpires };
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    // Lax rather than Strict: Strict breaks the "click the link in your email,
    // land logged in" flow, and every state-changing route additionally
    // enforces an origin check plus a CSRF token, so Lax is sufficient here.
    sameSite: 'lax',
    secure: isProduction() || env().APP_URL.startsWith('https://'),
    path: '/',
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isProduction(), path: '/', maxAge: 0 });
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return resolveSessionToken(token);
}

export async function resolveSessionToken(token: string): Promise<SessionUser | null> {
  const row = await queryOne<{
    session_id: string;
    csrf_secret: string;
    user_id: string;
    email: string;
    name: string;
    role: Role;
    disabled: boolean;
    mfa_enrolled: boolean;
  }>(
    `SELECT s.id AS session_id, s.csrf_secret, u.id AS user_id, u.email, u.name, u.role, u.disabled,
            (u.totp_enrolled_at IS NOT NULL) AS mfa_enrolled
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.idle_expires_at > now()
        AND s.absolute_expires_at > now()`,
    [keyedHash('session-token', token)],
  );
  if (!row || row.disabled) return null;

  // Rolling idle window. Written unconditionally rather than throttled: it is a
  // single indexed update, and skipping it risks logging out an active operator
  // in the middle of an incident.
  void query(
    `UPDATE sessions SET last_seen_at = now(), idle_expires_at = now() + ($2 || ' minutes')::interval WHERE id = $1`,
    [row.session_id, String(env().SESSION_IDLE_TTL_MINUTES)],
  ).catch(() => {});

  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    scopes: new Set(ROLE_SCOPES[row.role]),
    sessionId: row.session_id,
    csrfSecret: row.csrf_secret,
    mfaEnrolled: row.mfa_enrolled,
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await query(`UPDATE sessions SET revoked_at = now() WHERE id = $1`, [sessionId]);
}

/** Used after a password change or a role downgrade. */
export async function revokeAllSessionsForUser(userId: string, exceptSessionId?: string): Promise<void> {
  await query(
    `UPDATE sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND ($2::text IS NULL OR id <> $2)`,
    [userId, exceptSessionId ?? null],
  );
}
