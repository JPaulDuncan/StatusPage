'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

export function NewComponentForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const { pending, error, submit } = useSubmit('Could not create component.');

  const onSubmit = submit(async () => {
    await apiFetch('/api/v1/components', {
      method: 'POST',
      body: JSON.stringify({ name, description: description || null }),
    });
    setName('');
    setDescription('');
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} className="stack">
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
