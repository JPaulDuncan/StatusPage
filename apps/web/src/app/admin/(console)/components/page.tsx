import { getPage } from '@/lib/repo/page';
import { listComponents } from '@/lib/repo/components';
import { NewComponentForm } from './NewComponentForm';
import { ComponentStatusControls } from './ComponentStatusControls';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function ComponentsPage() {
  const page = await getPage();
  const components = await listComponents(page.id);

  return (
    <>
      <section className="card">
        <header>Add a component</header>
        <div className="body">
          <NewComponentForm />
        </div>
      </section>

      <section className="card">
        <header>Components ({components.length})</header>
        <div className="body">
          <ComponentStatusControls components={components.map((c) => ({ id: c.id, name: c.name, status: c.status }))} />
        </div>
      </section>
    </>
  );
}
