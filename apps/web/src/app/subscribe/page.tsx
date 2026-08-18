import Link from 'next/link';
import { getPage } from '@/lib/repo/page';
import { listComponents } from '@/lib/repo/components';
import { SubscribeForm } from './SubscribeForm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function SubscribePage() {
  const page = await getPage();
  const components = await listComponents(page.id);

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
        <header>Subscribe to updates</header>
        <div className="body">
          <SubscribeForm components={components.map((c) => ({ id: c.id, name: c.name }))} />
        </div>
      </section>

      <p className="small muted">
        Email subscriptions require confirmation. Webhook subscriptions are signed with HMAC-SHA256; the signing secret
        is shown once, when the subscription is created.
      </p>
    </main>
  );
}
