import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson, type RouteContext } from '@/lib/http/respond';
import { deleteComponent, getComponent, updateComponent } from '@/lib/repo/components';
import { getPage } from '@/lib/repo/page';
import { serializeComponent } from '@/lib/http/serialize';
import { updateComponentSchema } from '@/lib/validation';
import { looksLikeId } from '@/lib/ids';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';


async function componentId(context: IdContext): Promise<string> {
  const { id } = await context.params;
  if (!looksLikeId(id, 'cmp')) throw ApiError.notFound('No such component.');
  return id;
}

export const GET = handler(async (request, context: IdContext) => {
  await guard(request, { scope: 'components:read', allowAnonymous: true, mutating: false });
  const id = await componentId(context);
  const page = await getPage();
  const component = await getComponent(page.id, id);
  if (!component) throw ApiError.notFound('No such component.');
  return json({ component: serializeComponent(component) });
});

export const PATCH = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'components:write' });
  const id = await componentId(context);
  const body = await readJson(request, updateComponentSchema);
  const page = await getPage();

  const component = await updateComponent(
    page.id,
    id,
    {
      name: body.name,
      description: body.description,
      status: body.status,
      groupId: body.group_id,
      position: body.position,
      showcase: body.showcase,
      onlyShowIfDegraded: body.only_show_if_degraded,
    },
    ctx.principal.label,
  );
  if (!component) throw ApiError.notFound('No such component.');

  await ctx.audit({
    action: 'component.update',
    targetType: 'component',
    targetId: id,
    metadata: { fields: Object.keys(body), status: body.status ?? null },
  });

  return json({ component: serializeComponent(component) });
});

export const DELETE = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'components:write' });
  const id = await componentId(context);
  const page = await getPage();

  const deleted = await deleteComponent(page.id, id);
  await ctx.audit({
    action: 'component.delete',
    targetType: 'component',
    targetId: id,
    outcome: deleted ? 'success' : 'error',
  });
  if (!deleted) throw ApiError.notFound('No such component.');

  return json({ deleted: true });
});
