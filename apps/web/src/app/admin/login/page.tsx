import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default function LoginPage() {
  return (
    <main className="shell narrow">
      <section className="card">
        <header>Sign in</header>
        <div className="body">
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
