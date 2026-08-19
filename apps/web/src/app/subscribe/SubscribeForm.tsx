'use client';

import { useState } from 'react';
import { apiFetch } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

interface ComponentOption {
  id: string;
  name: string;
}

/**
 * The one interactive widget on the public side.
 *
 * It deliberately reports the same "check your inbox" outcome for every
 * successful call, mirroring the API: the server will not say whether an
 * address was already subscribed, and neither will the UI.
 */
export function SubscribeForm({ components }: { components: ComponentOption[] }) {
  const [kind, setKind] = useState<'email' | 'webhook'>('email');
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [success, setSuccess] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const { pending, error, submit } = useSubmit('Could not reach the server. Try again shortly.');

  const onSubmit = submit(async () => {
    setSuccess(null);
    setSecret(null);

    // `anonymous`: this endpoint is reached without a session, so there is no
    // CSRF token to send. Everything else -- the error envelope, the field-level
    // messages -- comes from the shared client.
    const payload = await apiFetch<{ signing_secret?: string | null }>('/api/v1/subscribers', {
      method: 'POST',
      anonymous: true,
      body: JSON.stringify(
        kind === 'email'
          ? { kind: 'email', email: value, component_ids: selected }
          : { kind: 'webhook', endpoint: value, component_ids: selected },
      ),
    });

    if (kind === 'webhook' && payload.signing_secret) setSecret(payload.signing_secret);
    setSuccess(
      kind === 'email'
        ? 'If that address can receive mail, a confirmation link is on its way.'
        : 'Webhook registered.',
    );
    setValue('');
  });

  return (
    <form onSubmit={onSubmit} className="stack">
      <div className="row">
        <label>
          <input type="radio" name="kind" checked={kind === 'email'} onChange={() => setKind('email')} /> Email
        </label>
        <label>
          <input type="radio" name="kind" checked={kind === 'webhook'} onChange={() => setKind('webhook')} /> Webhook
        </label>
      </div>

      <div>
        <label htmlFor="endpoint">{kind === 'email' ? 'Email address' : 'HTTPS endpoint'}</label>
        <input
          id="endpoint"
          type={kind === 'email' ? 'email' : 'url'}
          required
          maxLength={kind === 'email' ? 254 : 2000}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={kind === 'email' ? 'you@example.com' : 'https://example.com/hooks/status'}
        />
      </div>

      {components.length > 0 ? (
        <div>
          <label htmlFor="components">Components (none selected means all)</label>
          <select
            id="components"
            multiple
            size={Math.min(6, components.length)}
            value={selected}
            onChange={(e) => setSelected([...e.target.selectedOptions].map((o) => o.value))}
          >
            {components.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div>
        <button type="submit" disabled={pending || value.trim() === ''}>
          {pending ? 'Submitting...' : 'Subscribe'}
        </button>
      </div>

      {error ? <div className="notice error">{error}</div> : null}
      {success ? <div className="notice success">{success}</div> : null}
      {secret ? (
        <div className="stack">
          <div className="notice">Save this signing secret now. It is not recoverable.</div>
          <code className="token">{secret}</code>
        </div>
      ) : null}
    </form>
  );
}
