'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, clearCsrfCache } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

interface PasswordResult {
  mfa_required?: boolean;
  challenge?: string;
  recovery_available?: boolean;
}

/**
 * Two steps, one form.
 *
 * The password step either returns a session or a challenge. There is no
 * partially-signed-in state in between -- until the second factor is accepted
 * the browser holds nothing but an opaque challenge string.
 */
export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [code, setCode] = useState('');

  // The server returns one generic message for every credential failure, and
  // the hook surfaces it verbatim, so the UI never invents a more specific one.
  const { pending, error, submit } = useSubmit('Could not reach the server.');

  const finish = () => {
    clearCsrfCache();
    router.push('/admin');
    router.refresh();
  };

  const onPassword = submit(async () => {
    const result = await apiFetch<PasswordResult>('/api/auth/login', {
      method: 'POST',
      anonymous: true,
      body: JSON.stringify({ email, password }),
    });

    if (result.mfa_required && result.challenge) {
      setChallenge(result.challenge);
      setRecoveryAvailable(Boolean(result.recovery_available));
      setPassword('');
      return;
    }
    finish();
  });

  const onCode = submit(async () => {
    await apiFetch('/api/auth/mfa/verify', {
      method: 'POST',
      anonymous: true,
      body: JSON.stringify({ challenge, code: code.trim() }),
    });
    finish();
  });

  if (challenge) {
    return (
      <form onSubmit={onCode} className="stack">
        <p className="small muted">
          Enter the six-digit code from your authenticator
          {recoveryAvailable ? ', or one of your recovery codes' : ''}.
        </p>
        <div>
          <label htmlFor="code">Verification code</label>
          <input
            id="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            maxLength={40}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <div className="row">
          <button type="submit" disabled={pending || code.trim() === ''}>
            {pending ? 'Verifying...' : 'Verify'}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setChallenge(null);
              setCode('');
            }}
          >
            Start again
          </button>
        </div>
        {error ? <div className="notice error">{error}</div> : null}
      </form>
    );
  }

  return (
    <form onSubmit={onPassword} className="stack">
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
