import { handler, json } from '@/lib/http/respond';
import { currentUser } from '@/lib/auth/session';
import { getMfaState } from '@/lib/repo/mfa';
import { issueCsrfToken } from '@/lib/security/csrf';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Who am I, what CSRF token should I send, and is my account fully set up. */
export const GET = handler(async () => {
  const user = await currentUser();
  if (!user) return json({ authenticated: false });

  const mfa = await getMfaState(user.id);

  return json({
    authenticated: true,
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    scopes: [...user.scopes],
    csrf_token: issueCsrfToken(user.csrfSecret),
    mfa: {
      enrolled: mfa.enrolled,
      required: env().REQUIRE_MFA,
      recovery_codes_remaining: mfa.recoveryCodesRemaining,
    },
  });
});
