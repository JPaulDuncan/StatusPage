import Link from 'next/link';
import { listIncidents } from '@/lib/repo/incidents';
import { getPage } from '@/lib/repo/page';
import { IncidentCard } from '../components/IncidentCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PER_PAGE = 25;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const params = await searchParams;
  // Clamped rather than trusted: an unbounded `page` is a cheap way to make the
  // database scan for nothing.
  const current = Math.min(Math.max(Number.parseInt(params.page ?? '1', 10) || 1, 1), 200);

  const page = await getPage();
  const { items, total } = await listIncidents({ pageId: page.id, page: current, perPage: PER_PAGE });
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <main className="shell">
      <header className="masthead">
        <h1>
          <Link href="/">{page.name}</Link>
        </h1>
        <nav>
          <Link href="/">Current status</Link>
        </nav>
      </header>

      <section className="card">
        <header>Incident history</header>
        {items.length === 0 ? <div className="body muted">No incidents have been reported.</div> : null}
        {items.map((incident) => (
          <IncidentCard key={incident.id} incident={incident} />
        ))}
      </section>

      <div className="row" style={{ justifyContent: 'space-between' }}>
        {current > 1 ? <Link className="button secondary" href={`/history?page=${current - 1}`}>Newer</Link> : <span />}
        <span className="small muted">
          Page {current} of {pages}
        </span>
        {current < pages ? <Link className="button secondary" href={`/history?page=${current + 1}`}>Older</Link> : <span />}
      </div>
    </main>
  );
}
