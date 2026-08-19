import { guard } from '@/lib/http/guard';
import { handler, json } from '@/lib/http/respond';
import { clearSessionCookie, revokeSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = handler(async (request) => {
  const ctx = await guard(request, { allowAnonymous: true, allowUnenrolled: true });

  if (ctx.principal.type === 'user' && ctx.principal.sessionId) {
    // Revoked server-side as well as cleared client-side: a logout that only
    // deletes the cookie leaves a working session token in any proxy log or
    // browser history that captured it.
    await revokeSession(ctx.principal.sessionId);
    await ctx.audit({ action: 'auth.logout' });
  }

  await clearSessionCookie();
  return json({ ok: true });
});
