import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { currentUser, revokeAllSessionsForUser } from '@/lib/auth/session';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '@/lib/auth/password';
import { findUserById, updatePasswordHash } from '@/lib/repo/users';
import { rateLimit, RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z
  .object({
    current_password: z.string().min(1).max(200),
    new_password: z.string().min(1).max(200),
  })
  .strict();

/**
 * Changes the signed-in operator's own password.
 *
 * There is still no email-based reset flow, and that is deliberate -- a reset
 * link is an authentication bypass with a stamp of approval on it, and getting
 * one right means solving token lifetime, email trust and account enumeration
 * all at once. This covers the case that does not need any of that: an operator
 * who knows their current password and wants a different one.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { mutating: true, allowUnenrolled: true });
  if (ctx.principal.type !== 'user') throw ApiError.forbidden('This requires an interactive admin session.');

  const session = await currentUser();
  if (!session) throw ApiError.unauthorized();

  const limit = await rateLimit(RATE_LIMITS.login, `password-change:${session.id}`);
  if (!limit.allowed) throw ApiError.rateLimited(limit.retryAfterSeconds);

  const body = await readJson(request, schema);
  const user = await findUserById(session.id);
  if (!user) throw ApiError.unauthorized();

  // Proving knowledge of the current password is what stops an unlocked browser
  // being turned into permanent account takeover.
  if (!(await verifyPassword(body.current_password, user.password_hash))) {
    await ctx.audit({ action: 'auth.password_change_denied', outcome: 'denied', targetType: 'user', targetId: user.id });
    throw ApiError.unauthorized('Your current password is not correct.');
  }

  const policy = checkPasswordPolicy(body.new_password, [user.email, user.name]);
  if (!policy.ok) {
    throw ApiError.validation(policy.problems.map((message) => ({ field: 'new_password', message: `it ${message}` })));
  }
  if (body.new_password === body.current_password) {
    throw ApiError.validation([{ field: 'new_password', message: 'must differ from the current password' }]);
  }

  await updatePasswordHash(user.id, await hashPassword(body.new_password));

  // Every other session was established with the old password. If the change is
  // a response to a suspected compromise, leaving them alive defeats the point.
  await revokeAllSessionsForUser(user.id, session.sessionId);

  await ctx.audit({ action: 'auth.password_changed', targetType: 'user', targetId: user.id });
  return json({ changed: true, other_sessions_revoked: true });
});
