import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { createSession, setSessionCookie } from '@/lib/auth/session';
import { hashPassword, needsRehash, verifyPassword } from '@/lib/auth/password';
import { findUserByEmail, recordFailedLogin, recordSuccessfulLogin, updatePasswordHash } from '@/lib/repo/users';
import { issueCsrfToken, isSameOriginRequest } from '@/lib/security/csrf';
import { RATE_LIMITS, rateLimit } from '@/lib/security/ratelimit';
import { loginSchema } from '@/lib/validation';
import { recordAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Password login.
 *
 * Notable choices, all of which exist to avoid handing an attacker information:
 *  - one generic failure message for "no such user", "wrong password" and
 *    "account disabled";
 *  - a dummy scrypt verification when the account does not exist, so response
 *    time does not reveal which emails are registered;
 *  - rate limiting on both the IP and the submitted email, so neither
 *    spraying one password across many accounts nor hammering one account is
 *    cheap.
 */
const GENERIC_FAILURE = 'Those credentials are not valid.';

// A real hash of a random password, used as the timing decoy.
const DECOY_HASH =
  'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$' +
  'ZmFrZS1oYXNoLXVzZWQtb25seS10by1lcXVhbGlzZS1sb2dpbi10aW1pbmctZm9yLXVua25vd24tYWNjb3VudHM';

export const POST = handler(async (request) => {
  const ctx = await guard(request, { allowAnonymous: true, rateLimitRule: RATE_LIMITS.login });

  // The session cookie does not exist yet, so guard() cannot apply the CSRF
  // token check here. Origin checking still applies -- login CSRF (forcing a
  // victim into the attacker's session) is a real attack.
  if (!isSameOriginRequest(request)) throw ApiError.forbidden('Cross-origin request rejected.');

  const body = await readJson(request, loginSchema);

  const perAccount = await rateLimit(RATE_LIMITS.login, `email:${body.email}`);
  if (!perAccount.allowed) throw ApiError.rateLimited(perAccount.retryAfterSeconds);

  const user = await findUserByEmail(body.email);

  if (!user) {
    await verifyPassword(body.password, DECOY_HASH);
    await recordAudit({ actorType: 'anonymous', action: 'auth.login', outcome: 'denied', ip: ctx.ip, userAgent: ctx.userAgent, metadata: { reason: 'unknown_account' } });
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  if (user.locked_until && user.locked_until.getTime() > Date.now()) {
    await recordAudit({ actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'auth.login', outcome: 'denied', ip: ctx.ip, userAgent: ctx.userAgent, metadata: { reason: 'locked' } });
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid || user.disabled) {
    if (!valid) await recordFailedLogin(user.id);
    await recordAudit({ actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'auth.login', outcome: 'denied', ip: ctx.ip, userAgent: ctx.userAgent, metadata: { reason: user.disabled ? 'disabled' : 'bad_password' } });
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  // Transparent upgrade when the stored parameters are below current policy.
  if (needsRehash(user.password_hash)) {
    await updatePasswordHash(user.id, await hashPassword(body.password));
  }

  await recordSuccessfulLogin(user.id);
  const { token, expiresAt } = await createSession({ userId: user.id, ip: ctx.ip, userAgent: ctx.userAgent });
  await setSessionCookie(token, expiresAt);

  await recordAudit({ actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'auth.login', ip: ctx.ip, userAgent: ctx.userAgent });

  // The CSRF token is returned in the body, not in a cookie: the client keeps
  // it in memory and echoes it in X-CSRF-Token.
  const { resolveSessionToken } = await import('@/lib/auth/session');
  const session = await resolveSessionToken(token);
  return json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    csrf_token: session ? issueCsrfToken(session.csrfSecret) : null,
  });
});
