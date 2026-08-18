import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson, type RouteContext } from '@/lib/http/respond';
import { getIncident } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { postIncidentUpdate } from '@/lib/services/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import { componentStatusSchema, impactSchema, incidentStatusSchema, safeText } from '@/lib/validation';
import { idSchema } from '@/lib/validation';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const postUpdateSchema = z
  .object({
    status: incidentStatusSchema.optional(),
    body: safeText(10_000),
    impact: impactSchema.optional(),
    component_ids: z.array(idSchema('cmp')).max(200).optional(),
    component_status: componentStatusSchema.optional(),
    deliver_notifications: z.boolean().default(true),
    reopen: z.boolean().default(false),
  })
  .strict();

export const GET = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'incidents:read', allowAnonymous: true, mutating: false });
  const { id } = await context.params;
  const page = await getPage();
  const incident = await getIncident(page.id, id, ctx.principal.type !== 'anonymous');
  if (!incident) throw ApiError.notFound('No such incident.');
  return json({ incident_updates: serializeIncident(incident).incident_updates });
});

export const POST = handler(async (request, context: IdContext) => {
  const ctx = await guard(request, { scope: 'incidents:write' });
  const { id } = await context.params;
  const body = await readJson(request, postUpdateSchema);
  const page = await getPage();

  const incident = await postIncidentUpdate({
    pageId: page.id,
    incidentId: id,
    status: body.status,
    body: body.body,
    impact: body.impact,
    componentIds: body.component_ids,
    componentStatus: body.component_status,
    deliverNotifications: body.deliver_notifications,
    reopen: body.reopen,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'incident.update.create',
    targetType: 'incident',
    targetId: id,
    metadata: { status: incident.status, notifications: body.deliver_notifications },
  });

  return json({ incident: serializeIncident(incident) }, { status: 201 });
});
