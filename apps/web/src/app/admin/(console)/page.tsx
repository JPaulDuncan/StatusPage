import Link from 'next/link';
import { buildSummary } from '@/lib/services/summary';
import { pendingDeliveryCount } from '@/lib/notify/dispatch';
import { ComponentStatusControls } from './components/ComponentStatusControls';
import { formatDate } from '../../components/IncidentCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function AdminDashboard() {
  // includeHidden: operators see unpublished records; the public page does not.
  const summary = await buildSummary({ includeHidden: true });
  const pending = await pendingDeliveryCount();

  return (
    <>
      <section className="banner" data-indicator={summary.indicator}>
        <h2>{summary.description}</h2>
        <span className="meta">{pending} notification(s) queued</span>
      </section>

      <section className="card">
        <header>
          <span>Open incidents</span>
          <Link className="button" href="/admin/incidents/new">
            New incident
          </Link>
        </header>
        {summary.activeIncidents.length === 0 ? (
          <div className="body muted">Nothing open. Good.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Incident</th>
                <th>Status</th>
                <th>Impact</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {summary.activeIncidents.map((incident) => (
                <tr key={incident.id}>
                  <td>
                    <Link href={`/admin/incidents/${incident.id}`}>{incident.name}</Link>
                  </td>
                  <td>{incident.status}</td>
                  <td>{incident.impact}</td>
                  <td className="small muted">{formatDate(incident.started_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <header>Component status</header>
        <div className="body">
          <ComponentStatusControls
            components={summary.components.map((c) => ({ id: c.id, name: c.name, status: c.status }))}
          />
        </div>
      </section>
    </>
  );
}
