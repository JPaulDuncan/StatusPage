import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import {
  consumeChallenge,
  consumeRecoveryCode,
  findChallenge,
  getMfaState,
  recordChallengeAttempt,
  recordTotpStep,
} from '@/lib/repo/mfa';
import { findUserById } from '@/lib/repo/users';
import { issueSession } from '@/lib/services/auth';
import { verifyCode } from '@/lib/auth/totp';
import { recordAudit } from '@/lib/audit';
import { isSameOriginRequest } from '@/lib/security/csrf';
import { rateLimit, RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z
  .object({
    challenge: z.string().min(20).max(200),
    code: z.string().min(6).max(40),
  })
  .strict();

/**
 * Step two of sign-in: the second factor.
 *
 * Accepts either a TOTP code or a recovery code, in that order. Both paths end
 * at the same `issueSession`, so a session minted here is indistinguishable
 * from one minted by a single-factor login -- and just as revocable.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { allowAnonymous: true, rateLimitRule: RATE_LIMITS.mfa });
  if (!isSameOriginRequest(request)) throw ApiError.forbidden('Cross-origin request rejected.');

  const body = await readJson(request, schema);

  const challenge = await findChallenge(body.challenge);
  // One message for "no such challenge", "expired" and "too many attempts".
  // Distinguishing them tells an attacker which of their guesses was closest to
  // useful.
  if (!challenge) throw ApiError.unauthorized('That sign-in attempt has expired. Start again.');

  const perChallenge = await rateLimit(RATE_LIMITS.mfa, `challenge:${challenge.id}`);
  if (!perChallenge.allowed) throw ApiError.rateLimited(perChallenge.retryAfterSeconds);

  const user = await findUserById(challenge.userId);
  if (!user || user.disabled) {
    await consumeChallenge(challenge.id);
    throw ApiError.unauthorized('That sign-in attempt has expired. Start again.');
  }

  const state = await getMfaState(user.id);
  if (!state.enrolled || !state.secret) {
    await consumeChallenge(challenge.id);
    throw ApiError.unauthorized('That sign-in attempt has expired. Start again.');
  }

  const totp = verifyCode(state.secret, body.code, { lastUsedStep: state.lastStep });
  if (totp.valid && totp.step !== undefined) {
    // Recorded before the session exists, so a code cannot be spent twice even
    // if two requests race.
    await recordTotpStep(user.id, totp.step);
    await consumeChallenge(challenge.id);
    return json(await issueSession(user, { ip: ctx.ip, userAgent: ctx.userAgent }, 'totp'));
  }

  if (await consumeRecoveryCode(user.id, body.code)) {
    await consumeChallenge(challenge.id);
    await recordAudit({
      actorType: 'user',
      actorId: user.id,
      actorLabel: user.email,
      action: 'auth.mfa.recovery_code_used',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      metadata: { remaining: Math.max(0, state.recoveryCodesRemaining - 1) },
    });
    return json(await issueSession(user, { ip: ctx.ip, userAgent: ctx.userAgent }, 'recovery-code'));
  }

  await recordChallengeAttempt(challenge.id);
  await recordAudit({
    actorType: 'user',
    actorId: user.id,
    actorLabel: user.email,
    action: 'auth.mfa.failed',
    outcome: 'denied',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    metadata: { attempts: challenge.attempts + 1 },
  });

  throw ApiError.unauthorized('That code is not valid.');
});
