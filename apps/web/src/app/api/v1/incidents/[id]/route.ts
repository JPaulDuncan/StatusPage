import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson, type RouteContext } from '@/lib/http/respond';
import { deleteIncident, getIncident } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { postIncidentUpdate } from '@/lib/services/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import { updateIncidentSchema } from '@/lib/validation';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';


export const GET = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'incidents:read', allowAnonymous: true, mutating: false });
  const { id } = await context.params;
  const page = await getPage();
  const incident = await getIncident(page.id, id, ctx.principal.type !== 'anonymous');
  if (!incident) throw ApiError.notFound('No such incident.');
  return json({ incident: serializeIncident(incident) });
});

/**
 * PATCH doubles as "post an update", which is how incidents actually change:
 * the body is required because a status change with no explanation is the thing
 * subscribers complain about most.
 */
export const PATCH = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'incidents:write' });
  const { id } = await context.params;
  const body = await readJson(request, updateIncidentSchema);
  const page = await getPage();

  if (!body.body) throw ApiError.validation([{ field: 'body', message: 'an update body is required' }]);

  const incident = await postIncidentUpdate({
    pageId: page.id,
    incidentId: id,
    status: body.status,
    body: body.body,
    name: body.name,
    impact: body.impact,
    componentIds: body.component_ids,
    componentStatus: body.component_status,
    deliverNotifications: body.deliver_notifications,
    visible: body.visible,
    reopen: body.reopen,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'incident.update',
    targetType: 'incident',
    targetId: id,
    metadata: { status: incident.status, reopen: body.reopen, notifications: body.deliver_notifications },
  });

  return json({ incident: serializeIncident(incident) });
});

/**
 * Deleting an incident erases published history, so it needs the strongest
 * scope in the resource and is always audited. Resolving is the normal way to
 * end an incident; deletion exists for genuine mistakes (a test post, a wrong
 * page) and nothing else.
 */
export const DELETE = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'incidents:write' });
  const { id } = await context.params;
  const page = await getPage();

  const existing = await getIncident(page.id, id, true);
  const deleted = existing ? await deleteIncident(page.id, existing.id) : false;

  await ctx.audit({
    action: 'incident.delete',
    targetType: 'incident',
    targetId: id,
    outcome: deleted ? 'success' : 'error',
    metadata: { name: existing?.name ?? null, updates: existing?.updates.length ?? 0 },
  });

  if (!deleted) throw ApiError.notFound('No such incident.');
  return json({ deleted: true });
});
