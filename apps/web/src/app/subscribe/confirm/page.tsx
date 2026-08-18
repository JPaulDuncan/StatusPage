import Link from 'next/link';
import { confirmSubscriber } from '@/lib/repo/subscribers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const confirmed = token ? await confirmSubscriber(token) : false;

  return (
    <main className="shell">
      <section className="card">
        <header>Subscription confirmation</header>
        <div className="body stack">
          <div className={`notice ${confirmed ? 'success' : 'error'}`}>
            {confirmed
              ? 'Confirmed. You will receive updates for the components you selected.'
              : 'That confirmation link is invalid or has already been used.'}
          </div>
          <Link href="/">Back to the status page</Link>
        </div>
      </section>
    </main>
  );
}
