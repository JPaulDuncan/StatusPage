import Link from 'next/link';
import { getPage } from '@/lib/repo/page';
import { listIncidents } from '@/lib/repo/incidents';
import { IncidentTable } from '../IncidentTable';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function AdminIncidentsPage() {
  const page = await getPage();
  const [incidents, maintenances] = await Promise.all([
    listIncidents({ pageId: page.id, kind: 'incident', page: 1, perPage: 50, includeHidden: true }),
    listIncidents({ pageId: page.id, kind: 'maintenance', page: 1, perPage: 50, includeHidden: true }),
  ]);

  return (
    <>
      <section className="card">
        <header>
          <span>Incidents</span>
          <Link className="button" href="/admin/incidents/new">
            New incident
          </Link>
        </header>
        <IncidentTable rows={incidents.items} />
      </section>

      <section className="card">
        <header>Scheduled maintenance</header>
        <IncidentTable rows={maintenances.items} />
      </section>
    </>
  );
}
