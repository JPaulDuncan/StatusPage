import { guard } from '@/lib/http/guard';
import { handler, json } from '@/lib/http/respond';
import { buildSummary } from '@/lib/services/summary';
import { serializePage } from '@/lib/http/serialize';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/status -- the indicator alone, for badges and shell scripts. */
export const GET = handler(async (request) => {
  await guard(request, { scope: 'status:read', allowAnonymous: true, mutating: false });
  const summary = await buildSummary();
  return json(
    {
      page: serializePage(summary.page),
      status: { indicator: summary.indicator, description: summary.description },
    },
    { cache: 'public, max-age=15, s-maxage=15, stale-while-revalidate=60' },
  );
});
