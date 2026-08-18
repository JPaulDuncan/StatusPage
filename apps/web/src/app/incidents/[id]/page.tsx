import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getIncident } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { IncidentCard } from '../../components/IncidentCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const page = await getPage();

  // `includeHidden` is false: this route is public, so an unpublished incident
  // is indistinguishable from one that never existed.
  const incident = await getIncident(page.id, id, false);
  if (!incident) notFound();

  return (
    <main className="shell">
      <header className="masthead">
        <h1>
          <Link href="/">{page.name}</Link>
        </h1>
        <nav>
          <Link href="/history">Incident history</Link>
        </nav>
      </header>

      <section className="card">
        <IncidentCard incident={incident} linkTitle={false} />
      </section>
    </main>
  );
}
