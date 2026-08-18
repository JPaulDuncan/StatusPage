import { getPage } from '@/lib/repo/page';
import { listComponents } from '@/lib/repo/components';
import { NewIncidentForm } from './NewIncidentForm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function NewIncidentPage() {
  const page = await getPage();
  const components = await listComponents(page.id);

  return (
    <section className="card">
      <header>Open a new incident</header>
      <div className="body">
        <NewIncidentForm components={components.map((c) => ({ id: c.id, name: c.name }))} />
      </div>
    </section>
  );
}
