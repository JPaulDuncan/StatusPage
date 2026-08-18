import Link from 'next/link';
import { unsubscribeByToken } from '@/lib/repo/subscribers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const removed = token ? await unsubscribeByToken(token) : false;

  return (
    <main className="shell">
      <section className="card">
        <header>Unsubscribe</header>
        <div className="body stack">
          <div className={`notice ${removed ? 'success' : 'error'}`}>
            {removed
              ? 'Done. You will not receive further updates from this status page.'
              : 'That link is no longer valid, which usually means the subscription is already gone.'}
          </div>
          <Link href="/">Back to the status page</Link>
        </div>
      </section>
    </main>
  );
}
