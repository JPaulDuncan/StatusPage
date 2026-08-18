import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, type RouteContext } from '@/lib/http/respond';
import { deleteSubscriber } from '@/lib/repo/subscribers';
import { getPage } from '@/lib/repo/page';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const DELETE = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'subscribers:write' });
  const { id } = await context.params;
  const page = await getPage();

  const deleted = await deleteSubscriber(page.id, id);
  await ctx.audit({ action: 'subscriber.delete', targetType: 'subscriber', targetId: id, outcome: deleted ? 'success' : 'error' });
  if (!deleted) throw ApiError.notFound('No such subscriber.');
  return json({ deleted: true });
});
