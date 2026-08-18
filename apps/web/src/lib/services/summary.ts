import { getPage } from '@/lib/repo/page';
import { listComponentGroups, listComponents } from '@/lib/repo/components';
import { activeIncidentImpacts, listIncidents, maintenanceInProgress } from '@/lib/repo/incidents';
import { rollup, type Indicator } from '@/lib/domain/status';
import type { ComponentRecord, ComponentGroupRecord } from '@/lib/repo/components';
import type { IncidentWithDetail } from '@/lib/repo/incidents';
import type { PageRecord } from '@/lib/repo/page';

export interface StatusSummary {
  page: PageRecord;
  indicator: Indicator;
  description: string;
  components: ComponentRecord[];
  groups: ComponentGroupRecord[];
  activeIncidents: IncidentWithDetail[];
  upcomingMaintenances: IncidentWithDetail[];
  activeMaintenances: IncidentWithDetail[];
}

/**
 * The one query path that both the public page and `GET /api/v1/summary` use.
 *
 * Deriving the banner in a single place is what keeps the HTML and the JSON
 * from disagreeing -- a status page whose API says "operational" while the page
 * says "major outage" is worse than having no status page.
 */
export async function buildSummary(options: { includeHidden?: boolean } = {}): Promise<StatusSummary> {
  const page = await getPage();

  const [components, groups, incidents, maintenances, impacts, maintenanceActive] = await Promise.all([
    listComponents(page.id),
    listComponentGroups(page.id),
    listIncidents({ pageId: page.id, kind: 'incident', unresolved: true, page: 1, perPage: 50, includeHidden: options.includeHidden }),
    listIncidents({ pageId: page.id, kind: 'maintenance', unresolved: true, page: 1, perPage: 50, includeHidden: options.includeHidden }),
    activeIncidentImpacts(page.id),
    maintenanceInProgress(page.id),
  ]);

  const { indicator, description } = rollup({
    componentStatuses: components.map((c) => c.status),
    activeIncidentImpacts: impacts,
    maintenanceInProgress: maintenanceActive,
  });

  const now = Date.now();
  const upcoming = maintenances.items.filter((m) => m.status === 'scheduled' && (m.scheduled_for?.getTime() ?? 0) > now);
  const active = maintenances.items.filter((m) => m.status === 'in_progress' || m.status === 'verifying');

  return {
    page,
    indicator,
    description,
    components,
    groups,
    activeIncidents: incidents.items,
    upcomingMaintenances: upcoming,
    activeMaintenances: active,
  };
}
