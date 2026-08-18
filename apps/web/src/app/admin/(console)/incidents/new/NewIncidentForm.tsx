'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiClientError } from '../../../client';
import { COMPONENT_STATUSES, COMPONENT_STATUS_LABELS, IMPACTS, INCIDENT_STATUSES } from '@/lib/domain/status';

interface ComponentOption {
  id: string;
  name: string;
}

export function NewIncidentForm({ components }: { components: ComponentOption[] }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState<string>('investigating');
  const [impact, setImpact] = useState<string>('minor');
  const [componentIds, setComponentIds] = useState<string[]>([]);
  const [componentStatus, setComponentStatus] = useState<string>('');
  const [notify, setNotify] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const created = await apiFetch<{ incident: { id: string } }>('/api/v1/incidents', {
        method: 'POST',
        body: JSON.stringify({
          name,
          body,
          status,
          impact,
          component_ids: componentIds,
          ...(componentStatus ? { component_status: componentStatus } : {}),
          deliver_notifications: notify,
        }),
      });
      router.push(`/admin/incidents/${created.incident.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? (err.fields?.[0]?.message ?? err.message) : 'Could not open the incident.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div>
        <label htmlFor="name">Title</label>
        <input id="name" type="text" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </div>

      <div className="row">
        <div style={{ flex: 1 }}>
          <label htmlFor="status">Status</label>
          <select id="status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {INCIDENT_STATUSES.filter((s) => s !== 'postmortem').map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label htmlFor="impact">Impact</label>
          <select id="impact" value={impact} onChange={(e) => setImpact(e.target.value)}>
            {IMPACTS.filter((i) => i !== 'maintenance').map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="body">First update</label>
        <textarea
          id="body"
          required
          maxLength={10_000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="What are you seeing, and what are you doing about it?"
        />
        <p className="small muted">
          A restricted Markdown subset is supported: **bold**, _italic_, `code`, lists, and http(s) links.
        </p>
      </div>

      {components.length > 0 ? (
        <div className="row">
          <div style={{ flex: 1 }}>
            <label htmlFor="components">Affected components</label>
            <select
              id="components"
              multiple
              size={Math.min(6, components.length)}
              value={componentIds}
              onChange={(e) => setComponentIds([...e.target.selectedOptions].map((o) => o.value))}
            >
              {components.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label htmlFor="component-status">Set those components to</label>
            <select id="component-status" value={componentStatus} onChange={(e) => setComponentStatus(e.target.value)}>
              <option value="">Leave unchanged</option>
              {COMPONENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {COMPONENT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      <label>
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Notify subscribers
      </label>

      <div>
        <button type="submit" disabled={pending || name.trim() === '' || body.trim() === ''}>
          {pending ? 'Publishing...' : 'Publish incident'}
        </button>
      </div>

      {error ? <div className="notice error">{error}</div> : null}
    </form>
  );
}
