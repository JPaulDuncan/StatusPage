import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="shell">
      <section className="card">
        <header>Not found</header>
        <div className="body stack">
          <p className="muted">There is nothing at this address.</p>
          <Link href="/">Back to the status page</Link>
        </div>
      </section>
    </main>
  );
}
