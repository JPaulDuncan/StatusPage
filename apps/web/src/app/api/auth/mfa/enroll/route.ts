import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json } from '@/lib/http/respond';
import { currentUser } from '@/lib/auth/session';
import { beginEnrollment, getMfaState } from '@/lib/repo/mfa';
import { formatSecretForDisplay, otpauthUri } from '@/lib/auth/totp';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Starts enrolment: generates a secret and hands back the provisioning URI.
 *
 * The secret is stored but not activated. Nothing changes about how this
 * account signs in until a code produced from the secret is presented to
 * /activate, which is what stops an operator locking themselves out with a QR
 * code their phone never actually saved.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { mutating: true, allowUnenrolled: true });
  if (ctx.principal.type !== 'user') {
    throw ApiError.forbidden('Enrolment requires an interactive admin session.');
  }

  const user = await currentUser();
  if (!user) throw ApiError.unauthorized();

  const existing = await getMfaState(user.id);
  if (existing.enrolled) {
    // Re-enrolling has to go through /disable first, which requires the current
    // password and a current code. Otherwise anyone who walks up to an unlocked
    // browser can quietly swap the second factor for their own.
    throw ApiError.conflict('This account already has a second factor. Remove it before enrolling again.');
  }

  const secret = await beginEnrollment(user.id);
  await ctx.audit({ action: 'auth.mfa.enrollment_started', targetType: 'user', targetId: user.id });

  return json({
    secret,
    // For manual entry when a QR code cannot be scanned.
    secret_formatted: formatSecretForDisplay(secret),
    otpauth_uri: otpauthUri({ secret, account: user.email, issuer: env().MFA_ISSUER }),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
});
