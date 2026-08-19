import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { currentUser, revokeAllSessionsForUser } from '@/lib/auth/session';
import { activateEnrollment } from '@/lib/repo/mfa';
import { rateLimit, RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z.object({ code: z.string().min(6).max(10) }).strict();

/**
 * Completes enrolment by proving the secret works, and returns the recovery
 * codes -- once.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { mutating: true, allowUnenrolled: true });
  if (ctx.principal.type !== 'user') throw ApiError.forbidden('Enrolment requires an interactive admin session.');

  const user = await currentUser();
  if (!user) throw ApiError.unauthorized();

  const limit = await rateLimit(RATE_LIMITS.mfa, `activate:${user.id}`);
  if (!limit.allowed) throw ApiError.rateLimited(limit.retryAfterSeconds);

  const body = await readJson(request, schema);
  const result = await activateEnrollment(user.id, body.code);

  if (!result.activated) {
    await ctx.audit({ action: 'auth.mfa.activation_failed', outcome: 'denied', targetType: 'user', targetId: user.id });
    throw ApiError.unauthorized('That code is not valid. Check your device clock and try again.');
  }

  // Every other session predates the second factor, so it was established
  // under weaker authentication. Turning on MFA and leaving those alive would
  // mean an attacker who already had a session keeps it.
  await revokeAllSessionsForUser(user.id, user.sessionId);

  await ctx.audit({ action: 'auth.mfa.activated', targetType: 'user', targetId: user.id });

  return json({
    activated: true,
    recovery_codes: result.recoveryCodes,
    warning: 'Store these now. Each works once, they are shown only here, and they are the only way back in if the device is lost.',
  });
});
