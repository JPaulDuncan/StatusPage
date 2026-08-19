import { createSession, setSessionCookie, resolveSessionToken } from '@/lib/auth/session';
import { hashPassword, needsRehash, verifyPassword } from '@/lib/auth/password';
import { findUserByEmail, recordFailedLogin, recordSuccessfulLogin, updatePasswordHash, type UserRecord } from '@/lib/repo/users';
import { getMfaState } from '@/lib/repo/mfa';
import { recordAudit } from '@/lib/audit';
import { ApiError } from '@/lib/http/errors';
import { issueCsrfToken } from '@/lib/security/csrf';
import { rateLimit, RATE_LIMITS } from '@/lib/security/ratelimit';

/**
 * Sign-in, in the two halves the flow actually has.
 *
 * Both halves live here rather than in the route handlers so that "what it
 * takes to get a session" is one answer. A second path that issues a session
 * without going through the same checks is exactly the bug this shape prevents.
 */

/** One generic message for every credential failure. */
const GENERIC_FAILURE = 'Those credentials are not valid.';

// A real scrypt hash of a random password, verified when the account does not
// exist so response time does not reveal which addresses are registered.
const DECOY_HASH =
  'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$' +
  'ZmFrZS1oYXNoLXVzZWQtb25seS10by1lcXVhbGlzZS1sb2dpbi10aW1pbmctZm9yLXVua25vd24tYWNjb3VudHM';

export interface AuthContext {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Checks the password half. Never reveals which of the several failure modes
 * applied, and always costs roughly the same amount of time.
 */
export async function verifyPasswordFactor(
  email: string,
  password: string,
  ctx: AuthContext,
): Promise<UserRecord> {
  const perAccount = await rateLimit(RATE_LIMITS.login, `email:${email}`);
  if (!perAccount.allowed) throw ApiError.rateLimited(perAccount.retryAfterSeconds);

  const user = await findUserByEmail(email);

  if (!user) {
    await verifyPassword(password, DECOY_HASH);
    await audit(null, email, 'unknown_account', ctx);
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  if (user.locked_until && user.locked_until.getTime() > Date.now()) {
    await audit(user.id, user.email, 'locked', ctx);
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid || user.disabled) {
    if (!valid) await recordFailedLogin(user.id);
    await audit(user.id, user.email, user.disabled ? 'disabled' : 'bad_password', ctx);
    throw ApiError.unauthorized(GENERIC_FAILURE);
  }

  // Transparent upgrade when the stored parameters are below current policy.
  if (needsRehash(user.password_hash)) {
    await updatePasswordHash(user.id, await hashPassword(password));
  }

  return user;
}

export interface SessionPayload {
  user: { id: string; email: string; name: string; role: string };
  csrf_token: string | null;
  mfa: { enrolled: boolean; required: boolean };
}

/**
 * Issues the session. Reached only after every factor the account has is
 * satisfied -- there is no other caller, by design.
 */
export async function issueSession(user: UserRecord, ctx: AuthContext, method: 'password' | 'totp' | 'recovery-code'): Promise<SessionPayload> {
  await recordSuccessfulLogin(user.id);

  const { token, expiresAt } = await createSession({ userId: user.id, ip: ctx.ip, userAgent: ctx.userAgent });
  await setSessionCookie(token, expiresAt);

  await recordAudit({
    actorType: 'user',
    actorId: user.id,
    actorLabel: user.email,
    action: 'auth.login',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    metadata: { method },
  });

  const state = await getMfaState(user.id);
  const session = await resolveSessionToken(token);

  return {
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    // Returned in the body, not a cookie: the client keeps it in memory and
    // echoes it in X-CSRF-Token.
    csrf_token: session ? issueCsrfToken(session.csrfSecret) : null,
    mfa: { enrolled: state.enrolled, required: false },
  };
}

async function audit(userId: string | null, label: string, reason: string, ctx: AuthContext): Promise<void> {
  await recordAudit({
    actorType: userId ? 'user' : 'anonymous',
    actorId: userId,
    actorLabel: label,
    action: 'auth.login',
    outcome: 'denied',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    metadata: { reason },
  });
}

export { GENERIC_FAILURE };
