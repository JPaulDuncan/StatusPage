import { guard } from '@/lib/http/guard';
import { handler, json } from '@/lib/http/respond';
import { buildSummary } from '@/lib/services/summary';
import { serializeComponent, serializeComponentGroup, serializeIncident, serializePage } from '@/lib/http/serialize';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/summary -- the whole public picture in one request.
 *
 * Unauthenticated on purpose: this is the endpoint a customer's dashboard or an
 * uptime bot polls, and requiring a key would just push everyone to scraping
 * the HTML. It is still rate limited by IP, and only `visible` records appear.
 */
export const GET = handler(async (request) => {
  await guard(request, { scope: 'status:read', allowAnonymous: true, mutating: false });

  const summary = await buildSummary();

  return json(
    {
      page: serializePage(summary.page),
      status: { indicator: summary.indicator, description: summary.description },
      components: summary.components.map(serializeComponent),
      component_groups: summary.groups.map(serializeComponentGroup),
      incidents: summary.activeIncidents.map(serializeIncident),
      scheduled_maintenances: [...summary.activeMaintenances, ...summary.upcomingMaintenances].map(serializeIncident),
    },
    {
      // Short shared-cache window. During an outage this endpoint is the single
      // hottest thing in the deployment; 15 seconds of staleness is a fair price
      // for surviving the traffic, and stale-while-revalidate keeps it serving
      // if the database is struggling.
      cache: 'public, max-age=15, s-maxage=15, stale-while-revalidate=60',
    },
  );
});
