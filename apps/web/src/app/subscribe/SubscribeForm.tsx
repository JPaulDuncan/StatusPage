'use client';

import { useState } from 'react';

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
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setMessage(null);
    setSecret(null);

    try {
      const response = await fetch('/api/v1/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          kind === 'email'
            ? { kind: 'email', email: value, component_ids: selected }
            : { kind: 'webhook', endpoint: value, component_ids: selected },
        ),
      });
      const payload = (await response.json()) as {
        error?: { message?: string; fields?: Array<{ message: string }> };
        signing_secret?: string | null;
      };

      if (!response.ok) {
        const detail = payload.error?.fields?.[0]?.message ?? payload.error?.message ?? 'Subscription failed.';
        setMessage({ tone: 'error', text: detail });
        return;
      }

      if (kind === 'webhook' && payload.signing_secret) setSecret(payload.signing_secret);
      setMessage({
        tone: 'success',
        text:
          kind === 'email'
            ? 'If that address can receive mail, a confirmation link is on its way.'
            : 'Webhook registered.',
      });
      setValue('');
    } catch {
      setMessage({ tone: 'error', text: 'Could not reach the server. Try again shortly.' });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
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

      {message ? <div className={`notice ${message.tone}`}>{message.text}</div> : null}
      {secret ? (
        <div className="stack">
          <div className="notice">Save this signing secret now. It is not recoverable.</div>
          <code className="token">{secret}</code>
        </div>
      ) : null}
    </form>
  );
}
