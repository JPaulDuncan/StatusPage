'use client';

import { useState } from 'react';
import { apiFetch } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

export function PasswordPanel() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const { pending, error, submit } = useSubmit('Could not change the password.');

  const onSubmit = submit(async () => {
    setDone(false);
    await apiFetch('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ current_password: current, new_password: next }),
    });
    setCurrent('');
    setNext('');
    setDone(true);
  });

  return (
    <form onSubmit={onSubmit} className="stack">
      <div>
        <label htmlFor="cp">Current password</label>
        <input id="cp" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div>
        <label htmlFor="np">New password</label>
        <input id="np" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <p className="small muted">At least 12 characters. Length beats punctuation.</p>
      </div>
      <div>
        <button type="submit" disabled={pending || !current || !next}>
          {pending ? 'Changing...' : 'Change password'}
        </button>
      </div>
      {error ? <div className="notice error">{error}</div> : null}
      {done ? <div className="notice success">Password changed. Your other sessions have been signed out.</div> : null}
    </form>
  );
}
