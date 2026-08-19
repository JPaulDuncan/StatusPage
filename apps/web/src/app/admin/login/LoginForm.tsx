'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, clearCsrfCache } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // The server returns one generic message for every credential failure, and
  // the hook surfaces it verbatim, so the UI never invents a more specific one.
  const { pending, error, submit } = useSubmit('Could not reach the server.');

  const onSubmit = submit(async () => {
    // `anonymous`: there is no session yet, so there is no CSRF token to send.
    // The login route enforces the origin check instead.
    await apiFetch('/api/auth/login', {
      method: 'POST',
      anonymous: true,
      body: JSON.stringify({ email, password }),
    });
    clearCsrfCache();
    router.push('/admin');
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} className="stack">
      <div>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div>
        <button type="submit" disabled={pending}>
          {pending ? 'Signing in...' : 'Sign in'}
        </button>
      </div>
      {error ? <div className="notice error">{error}</div> : null}
    </form>
  );
}
