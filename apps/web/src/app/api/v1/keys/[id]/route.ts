import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, type RouteContext } from '@/lib/http/respond';
import { revokeApiKey } from '@/lib/auth/apikey';
import { currentUser } from '@/lib/auth/session';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const DELETE = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { mutating: true });
  if (ctx.principal.type === 'anonymous') throw ApiError.unauthorized();
  if (ctx.principal.type !== 'user') throw ApiError.forbidden('API keys can only be revoked from an admin session.');

  const user = await currentUser();
  if (!user || (user.role !== 'owner' && user.role !== 'admin')) {
    throw ApiError.forbidden('Only owners and admins can revoke API keys.');
  }

  const { id } = await context.params;
  const revoked = await revokeApiKey(id);

  await ctx.audit({ action: 'apikey.revoke', targetType: 'api_key', targetId: id, outcome: revoked ? 'success' : 'error' });
  if (!revoked) throw ApiError.notFound('No such key, or it is already revoked.');

  // Revocation is immediate: verifyApiKey re-reads the row on every request,
  // so there is no token lifetime to wait out.
  return json({ revoked: true });
});
