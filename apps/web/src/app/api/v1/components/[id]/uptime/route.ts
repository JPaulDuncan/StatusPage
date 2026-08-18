import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, parseQuery, type RouteContext } from '@/lib/http/respond';
import { componentUptime, getComponent } from '@/lib/repo/components';
import { getPage } from '@/lib/repo/page';
import { overallUptime } from '@/lib/domain/uptime';
import { uptimeQuerySchema } from '@/lib/validation';
import { looksLikeId } from '@/lib/ids';

type IdContext = RouteContext<{ id: string }>;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request, context: IdContext) => {
  await guard(request, { scope: 'components:read', allowAnonymous: true, mutating: false });

  const { id } = await context.params;
  if (!looksLikeId(id, 'cmp')) throw ApiError.notFound('No such component.');

  const { days } = parseQuery(request, uptimeQuerySchema);
  const page = await getPage();
  const component = await getComponent(page.id, id);
  if (!component) throw ApiError.notFound('No such component.');

  const daily = await componentUptime(id, days);
  return json(
    {
      component_id: id,
      days,
      uptime: overallUptime(daily),
      daily: daily.map((d) => ({
        date: d.date,
        uptime: d.uptime,
        worst_status: d.worstStatus,
        down_seconds: d.downSeconds,
        excluded_seconds: d.excludedSeconds,
      })),
    },
    { cache: 'public, max-age=300, s-maxage=300' },
  );
});
