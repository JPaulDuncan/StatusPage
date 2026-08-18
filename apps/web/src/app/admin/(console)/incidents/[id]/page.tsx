import { notFound } from 'next/navigation';
import { getPage } from '@/lib/repo/page';
import { getIncident } from '@/lib/repo/incidents';
import { IncidentCard } from '../../../../components/IncidentCard';
import { UpdateIncidentForm } from './UpdateIncidentForm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function AdminIncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const page = await getPage();
  const incident = await getIncident(page.id, id, true);
  if (!incident) notFound();

  return (
    <>
      <section className="card">
        <header>Post an update</header>
        <div className="body">
          <UpdateIncidentForm
            incidentId={incident.id}
            kind={incident.kind}
            currentStatus={incident.status}
            currentImpact={incident.impact}
          />
        </div>
      </section>

      <section className="card">
        <header>Timeline</header>
        <IncidentCard incident={incident} linkTitle={false} />
      </section>
    </>
  );
}
