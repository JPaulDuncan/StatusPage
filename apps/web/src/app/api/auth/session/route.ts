import { handler, json } from '@/lib/http/respond';
import { currentUser } from '@/lib/auth/session';
import { issueCsrfToken } from '@/lib/security/csrf';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Who am I, and what CSRF token should I send with my next mutation. */
export const GET = handler(async () => {
  const user = await currentUser();
  if (!user) return json({ authenticated: false }, { status: 200 });

  return json({
    authenticated: true,
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    scopes: [...user.scopes],
    csrf_token: issueCsrfToken(user.csrfSecret),
  });
});
