import Link from 'next/link';
import { getPage } from '@/lib/repo/page';
import { listIncidents } from '@/lib/repo/incidents';
import { formatDate } from '../../../components/IncidentCard';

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

function IncidentTable({ rows }: { rows: Awaited<ReturnType<typeof listIncidents>>['items'] }) {
  if (rows.length === 0) return <div className="body muted">Nothing here yet.</div>;
  return (
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Status</th>
          <th>Impact</th>
          <th>Started</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>
              <Link href={`/admin/incidents/${row.id}`}>{row.name}</Link>
            </td>
            <td>{row.status}</td>
            <td>{row.impact}</td>
            <td className="small muted">{formatDate(row.started_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
