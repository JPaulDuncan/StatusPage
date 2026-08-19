import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { currentUser } from '@/lib/auth/session';
import { verifyPassword } from '@/lib/auth/password';
import { findUserById } from '@/lib/repo/users';
import { consumeRecoveryCode, disableMfa, getMfaState } from '@/lib/repo/mfa';
import { verifyCode } from '@/lib/auth/totp';
import { env } from '@/lib/env';
import { rateLimit, RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z
  .object({
    password: z.string().min(1).max(200),
    code: z.string().min(6).max(40),
  })
  .strict();

/**
 * Removes the second factor. Requires the current password *and* a current
 * code, because a session alone is not enough: an unlocked browser must not be
 * a route to downgrading the account's authentication.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { mutating: true });
  if (ctx.principal.type !== 'user') throw ApiError.forbidden('This requires an interactive admin session.');

  const session = await currentUser();
  if (!session) throw ApiError.unauthorized();

  if (env().REQUIRE_MFA) {
    throw ApiError.forbidden('This deployment requires every operator to hold a second factor.');
  }

  const limit = await rateLimit(RATE_LIMITS.mfa, `disable:${session.id}`);
  if (!limit.allowed) throw ApiError.rateLimited(limit.retryAfterSeconds);

  const body = await readJson(request, schema);
  const user = await findUserById(session.id);
  if (!user) throw ApiError.unauthorized();

  const state = await getMfaState(user.id);
  if (!state.enrolled || !state.secret) throw ApiError.conflict('This account has no second factor.');

  const passwordOk = await verifyPassword(body.password, user.password_hash);
  const codeOk =
    verifyCode(state.secret, body.code, { lastUsedStep: state.lastStep }).valid ||
    (await consumeRecoveryCode(user.id, body.code));

  if (!passwordOk || !codeOk) {
    await ctx.audit({ action: 'auth.mfa.disable_denied', outcome: 'denied', targetType: 'user', targetId: user.id });
    throw ApiError.unauthorized('Those credentials are not valid.');
  }

  await disableMfa(user.id);
  await ctx.audit({ action: 'auth.mfa.disabled', targetType: 'user', targetId: user.id });

  return json({ disabled: true });
});
