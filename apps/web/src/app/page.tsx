import Link from 'next/link';
import { buildSummary } from '@/lib/services/summary';
import { componentUptime } from '@/lib/repo/components';
import { overallUptime, type DayUptime } from '@/lib/domain/uptime';
import { StatusPill } from './components/StatusPill';
import { UptimeBar } from './components/UptimeBar';
import { IncidentCard } from './components/IncidentCard';
import { formatDate } from '@/lib/format';

// Rendered per request. A status page that serves a cached "all systems
// operational" during an outage is worse than one that is a little slower.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UPTIME_DAYS = 90;

export default async function StatusPageHome() {
  const summary = await buildSummary();

  // Uptime for the components actually shown, fetched in parallel.
  const shown = summary.components.filter((c) => c.showcase && !(c.only_show_if_degraded && c.status === 'operational'));
  const uptimes = new Map<string, DayUptime[]>(
    await Promise.all(shown.map(async (c) => [c.id, await componentUptime(c.id, UPTIME_DAYS)] as const)),
  );

  const grouped = groupComponents(shown, summary.groups);

  return (
    <main className="shell">
      <header className="masthead">
        <h1>{summary.page.name}</h1>
        <nav>
          <Link href="/history">Incident history</Link>
          <Link href="/subscribe">Subscribe</Link>
          {summary.page.support_url ? <a href={summary.page.support_url}>Support</a> : null}
        </nav>
      </header>

      <section className="banner" data-indicator={summary.indicator}>
        <h2>{summary.description}</h2>
        <span className="meta">Updated {formatDate(new Date())}</span>
      </section>

      {summary.activeIncidents.length > 0 ? (
        <section className="card">
          <header>Active incidents</header>
          {summary.activeIncidents.map((incident) => (
            <IncidentCard key={incident.id} incident={incident} />
          ))}
        </section>
      ) : null}

      {summary.activeMaintenances.length > 0 ? (
        <section className="card">
          <header>Maintenance in progress</header>
          {summary.activeMaintenances.map((incident) => (
            <IncidentCard key={incident.id} incident={incident} />
          ))}
        </section>
      ) : null}

      <section className="card">
        <header>
          <span>Components</span>
          <span className="small muted">{UPTIME_DAYS}-day uptime</span>
        </header>
        {grouped.map((group) => (
          <div key={group.id ?? 'ungrouped'}>
            {group.name ? <div className="component-group-title">{group.name}</div> : null}
            {group.components.map((component) => {
              const days = uptimes.get(component.id) ?? [];
              return (
                <div key={component.id}>
                  <div className="component">
                    <div>
                      <div className="name">{component.name}</div>
                      {component.description ? <div className="description">{component.description}</div> : null}
                    </div>
                    <StatusPill status={component.status} />
                  </div>
                  <UptimeBar days={days} uptime={overallUptime(days)} />
                </div>
              );
            })}
          </div>
        ))}
        {shown.length === 0 ? <div className="body muted">No components have been configured yet.</div> : null}
      </section>

      {summary.upcomingMaintenances.length > 0 ? (
        <section className="card">
          <header>Scheduled maintenance</header>
          {summary.upcomingMaintenances.map((incident) => (
            <IncidentCard key={incident.id} incident={incident} />
          ))}
        </section>
      ) : null}

      <footer className="site">
        <p>
          Machine-readable status: <a href="/api/v1/summary">/api/v1/summary</a>
        </p>
      </footer>
    </main>
  );
}

interface Grouped {
  id: string | null;
  name: string | null;
  components: Awaited<ReturnType<typeof buildSummary>>['components'];
}

function groupComponents(
  components: Awaited<ReturnType<typeof buildSummary>>['components'],
  groups: Awaited<ReturnType<typeof buildSummary>>['groups'],
): Grouped[] {
  const out: Grouped[] = [];
  const ungrouped = components.filter((c) => !c.group_id);
  if (ungrouped.length > 0) out.push({ id: null, name: null, components: ungrouped });

  for (const group of groups) {
    const members = components.filter((c) => c.group_id === group.id);
    if (members.length > 0) out.push({ id: group.id, name: group.name, components: members });
  }
  return out;
}
