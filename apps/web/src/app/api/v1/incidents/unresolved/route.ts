import { guard } from '@/lib/http/guard';
import { handler, json } from '@/lib/http/respond';
import { listIncidents } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { serializeIncident } from '@/lib/http/serialize';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/incidents/unresolved -- what an alerting integration polls. */
export const GET = handler(async (request) => {
  await guard(request, { scope: 'incidents:read', allowAnonymous: true, mutating: false });
  const page = await getPage();
  const { items } = await listIncidents({
    pageId: page.id,
    kind: 'incident',
    unresolved: true,
    page: 1,
    perPage: 100,
  });
  return json({ incidents: items.map(serializeIncident) }, { cache: 'public, max-age=15, s-maxage=15' });
});
