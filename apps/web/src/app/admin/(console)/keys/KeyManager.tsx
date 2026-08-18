'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiClientError } from '../../client';

interface ScopeOption {
  scope: string;
  description: string;
}

/**
 * Key issuance UI.
 *
 * Two deliberate frictions: no scope is pre-selected, and the expiry field
 * defaults to 90 days. A key with every scope and no expiry is the easiest
 * thing to create and the worst thing to leak, so the path of least resistance
 * points the other way.
 */
export function KeyManager({ availableScopes }: { availableScopes: ScopeOption[] }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiresInDays, setExpiresInDays] = useState('90');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  function toggle(scope: string) {
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setToken(null);
    try {
      const result = await apiFetch<{ token: string }>('/api/v1/keys', {
        method: 'POST',
        body: JSON.stringify({
          name,
          scopes,
          ...(expiresInDays ? { expires_in_days: Number(expiresInDays) } : {}),
        }),
      });
      setToken(result.token);
      setName('');
      setScopes([]);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? (err.fields?.[0]?.message ?? err.message) : 'Could not issue the key.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div>
        <label htmlFor="key-name">Name</label>
        <input
          id="key-name"
          type="text"
          required
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="mcp-readonly"
        />
      </div>

      <div>
        <label>Scopes</label>
        <div className="stack" style={{ gap: 4 }}>
          {availableScopes.map((option) => (
            <label key={option.scope} style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={scopes.includes(option.scope)} onChange={() => toggle(option.scope)} />{' '}
              <code>{option.scope}</code> <span className="muted small">{option.description}</span>
            </label>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="expiry">Expires in (days, blank for never)</label>
        <input
          id="expiry"
          type="text"
          inputMode="numeric"
          value={expiresInDays}
          onChange={(e) => setExpiresInDays(e.target.value.replace(/[^0-9]/g, ''))}
        />
      </div>

      <div>
        <button type="submit" disabled={pending || name.trim() === '' || scopes.length === 0}>
          {pending ? 'Issuing...' : 'Issue key'}
        </button>
      </div>

      {error ? <div className="notice error">{error}</div> : null}
      {token ? (
        <div className="stack">
          <div className="notice success">Copy this token now. The server stores only a hash of it.</div>
          <code className="token">{token}</code>
        </div>
      ) : null}
    </form>
  );
}
