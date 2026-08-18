import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson, type RouteContext } from '@/lib/http/respond';
import { getIncident } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { postIncidentUpdate } from '@/lib/services/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import { updateMaintenanceSchema } from '@/lib/validation';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';


export const GET = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'maintenances:read', allowAnonymous: true, mutating: false });
  const { id } = await context.params;
  const page = await getPage();
  const maintenance = await getIncident(page.id, id, ctx.principal.type !== 'anonymous');
  if (!maintenance || maintenance.kind !== 'maintenance') throw ApiError.notFound('No such maintenance window.');
  return json({ scheduled_maintenance: serializeIncident(maintenance) });
});

export const PATCH = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'maintenances:write' });
  const { id } = await context.params;
  const body = await readJson(request, updateMaintenanceSchema);
  const page = await getPage();

  const existing = await getIncident(page.id, id, true);
  if (!existing || existing.kind !== 'maintenance') throw ApiError.notFound('No such maintenance window.');
  if (!body.body) throw ApiError.validation([{ field: 'body', message: 'an update body is required' }]);

  // Starting a window flips its components to under_maintenance; completing it
  // hands them back via the shared resolve path.
  const componentStatus = body.status === 'in_progress' ? ('under_maintenance' as const) : undefined;

  const maintenance = await postIncidentUpdate({
    pageId: page.id,
    incidentId: existing.id,
    status: body.status,
    body: body.body,
    name: body.name,
    componentIds: body.component_ids ?? existing.component_ids,
    componentStatus,
    deliverNotifications: body.deliver_notifications,
    reopen: body.reopen,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'maintenance.update',
    targetType: 'incident',
    targetId: existing.id,
    metadata: { status: maintenance.status },
  });

  return json({ scheduled_maintenance: serializeIncident(maintenance) });
});
