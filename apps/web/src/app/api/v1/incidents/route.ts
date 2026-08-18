import { guard } from '@/lib/http/guard';
import { handler, json, parseQuery, readJson } from '@/lib/http/respond';
import { listIncidents } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { openIncident } from '@/lib/services/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import { createIncidentSchema, incidentQuerySchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request) => {
  const ctx = await guard(request, { scope: 'incidents:read', allowAnonymous: true, mutating: false });
  const q = parseQuery(request, incidentQuerySchema);
  const page = await getPage();

  const { items, total } = await listIncidents({
    pageId: page.id,
    kind: q.kind ?? 'incident',
    status: q.status,
    unresolved: q.unresolved,
    page: q.page,
    perPage: q.per_page,
    // Hidden incidents (drafts, internal-only) are never served anonymously.
    includeHidden: ctx.principal.type !== 'anonymous',
  });

  return json({
    incidents: items.map(serializeIncident),
    pagination: { page: q.page, per_page: q.per_page, total },
  });
});

export const POST = handler(async (request) => {
  const ctx = await guard(request, { scope: 'incidents:write' });
  const body = await readJson(request, createIncidentSchema);
  const page = await getPage();

  const incident = await openIncident({
    pageId: page.id,
    kind: 'incident',
    name: body.name,
    status: body.status,
    impact: body.impact,
    body: body.body,
    componentIds: body.component_ids,
    componentStatus: body.component_status,
    deliverNotifications: body.deliver_notifications,
    startedAt: body.started_at,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'incident.create',
    targetType: 'incident',
    targetId: incident.id,
    metadata: {
      name: incident.name,
      impact: incident.impact,
      components: incident.component_ids.length,
      notifications: body.deliver_notifications,
    },
  });

  return json({ incident: serializeIncident(incident) }, { status: 201 });
});
