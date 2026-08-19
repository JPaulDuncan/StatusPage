import { recordAudit } from '@/lib/audit';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { createChallenge, getMfaState } from '@/lib/repo/mfa';
import { issueSession, verifyPasswordFactor } from '@/lib/services/auth';
import { isSameOriginRequest } from '@/lib/security/csrf';
import { hashIp } from '@/lib/security/keys';
import { RATE_LIMITS } from '@/lib/security/ratelimit';
import { loginSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Step one of sign-in: the password.
 *
 * When the account holds a second factor this returns a challenge and *no*
 * session cookie. There is no partially-authenticated session at any point --
 * either every factor is satisfied and a session exists, or none does.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { allowAnonymous: true, rateLimitRule: RATE_LIMITS.login });

  // The session cookie does not exist yet, so guard() cannot apply the CSRF
  // token check here. Origin checking still applies -- login CSRF, forcing a
  // victim into the attacker's session, is a real attack.
  if (!isSameOriginRequest(request)) throw ApiError.forbidden('Cross-origin request rejected.');

  const body = await readJson(request, loginSchema);
  const user = await verifyPasswordFactor(body.email, body.password, { ip: ctx.ip, userAgent: ctx.userAgent });

  const mfa = await getMfaState(user.id);
  if (mfa.enrolled) {
    const challenge = await createChallenge(user.id, hashIp(ctx.ip));
    await recordAudit({
      actorType: 'user',
      actorId: user.id,
      actorLabel: user.email,
      action: 'auth.mfa.challenged',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
    return json({
      mfa_required: true,
      challenge,
      // So the client knows whether to offer the recovery-code field.
      recovery_available: mfa.recoveryCodesRemaining > 0,
    });
  }

  return json(await issueSession(user, { ip: ctx.ip, userAgent: ctx.userAgent }, 'password'));
});
