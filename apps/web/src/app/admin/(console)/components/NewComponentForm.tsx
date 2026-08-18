'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiClientError } from '../../client';

export function NewComponentForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await apiFetch('/api/v1/components', {
        method: 'POST',
        body: JSON.stringify({ name, description: description || null }),
      });
      setName('');
      setDescription('');
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? (err.fields?.[0]?.message ?? err.message) : 'Could not create component.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div>
        <label htmlFor="name">Name</label>
        <input id="name" type="text" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor="description">Description (optional)</label>
        <input
          id="description"
          type="text"
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div>
        <button type="submit" disabled={pending || name.trim() === ''}>
          {pending ? 'Adding...' : 'Add component'}
        </button>
      </div>
      {error ? <div className="notice error">{error}</div> : null}
    </form>
  );
}
