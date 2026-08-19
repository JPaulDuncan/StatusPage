import { ApiError } from '@/lib/http/errors';
import { requireKeyAdmin } from '@/lib/http/admin-session';
import { handler, json, type IdRouteContext } from '@/lib/http/respond';
import { revokeApiKey } from '@/lib/auth/apikey';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const DELETE = handler(async (request, context: IdRouteContext) => {
  const { ctx } = await requireKeyAdmin(request, 'revoked');
  const { id } = await context.params;
  const revoked = await revokeApiKey(id);

  await ctx.audit({ action: 'apikey.revoke', targetType: 'api_key', targetId: id, outcome: revoked ? 'success' : 'error' });
  if (!revoked) throw ApiError.notFound('No such key, or it is already revoked.');

  // Revocation is immediate: verifyApiKey re-reads the row on every request,
  // so there is no token lifetime to wait out.
  return json({ revoked: true });
});
