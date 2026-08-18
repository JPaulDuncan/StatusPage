import { guard } from '@/lib/http/guard';
import { handler, json, parseQuery, readJson } from '@/lib/http/respond';
import { listIncidents } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { openIncident } from '@/lib/services/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import { createMaintenanceSchema, incidentQuerySchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request) => {
  const ctx = await guard(request, { scope: 'maintenances:read', allowAnonymous: true, mutating: false });
  const q = parseQuery(request, incidentQuerySchema);
  const page = await getPage();

  const { items, total } = await listIncidents({
    pageId: page.id,
    kind: 'maintenance',
    status: q.status,
    unresolved: q.unresolved,
    page: q.page,
    perPage: q.per_page,
    includeHidden: ctx.principal.type !== 'anonymous',
  });

  return json({
    scheduled_maintenances: items.map(serializeIncident),
    pagination: { page: q.page, per_page: q.per_page, total },
  });
});

export const POST = handler(async (request) => {
  const ctx = await guard(request, { scope: 'maintenances:write' });
  const body = await readJson(request, createMaintenanceSchema);
  const page = await getPage();

  const maintenance = await openIncident({
    pageId: page.id,
    kind: 'maintenance',
    name: body.name,
    status: 'scheduled',
    impact: 'maintenance',
    body: body.body,
    componentIds: body.component_ids,
    deliverNotifications: body.deliver_notifications,
    startedAt: body.scheduled_for,
    scheduledFor: body.scheduled_for,
    scheduledUntil: body.scheduled_until,
    autoTransition: body.auto_transition,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'maintenance.create',
    targetType: 'incident',
    targetId: maintenance.id,
    metadata: {
      name: maintenance.name,
      scheduled_for: body.scheduled_for.toISOString(),
      scheduled_until: body.scheduled_until.toISOString(),
    },
  });

  return json({ scheduled_maintenance: serializeIncident(maintenance) }, { status: 201 });
});
