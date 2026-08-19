'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';
import { IMPACTS, INCIDENT_STATUSES, MAINTENANCE_STATUSES } from '@/lib/domain/status';

export function UpdateIncidentForm({
  incidentId,
  kind,
  currentStatus,
  currentImpact,
}: {
  incidentId: string;
  kind: 'incident' | 'maintenance';
  currentStatus: string;
  currentImpact: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(currentStatus);
  const [impact, setImpact] = useState(currentImpact);
  const [body, setBody] = useState('');
  const [notify, setNotify] = useState(true);
  const [reopen, setReopen] = useState(false);
  // A 409 here is the lifecycle guard refusing to move an incident backwards;
  // the hook surfaces the server's wording, which names the box to tick.
  const { pending, error, submit } = useSubmit('Update failed.');

  const statuses = kind === 'incident' ? INCIDENT_STATUSES : MAINTENANCE_STATUSES;
  const path =
    kind === 'incident'
      ? `/api/v1/incidents/${encodeURIComponent(incidentId)}`
      : `/api/v1/scheduled-maintenances/${encodeURIComponent(incidentId)}`;

  const onSubmit = submit(async () => {
    await apiFetch(path, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        body,
        ...(kind === 'incident' ? { impact } : {}),
        deliver_notifications: notify,
        reopen,
      }),
    });
    setBody('');
    setReopen(false);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} className="stack">
      <div className="row">
        <div style={{ flex: 1 }}>
          <label htmlFor="status">Status</label>
          <select id="status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {kind === 'incident' ? (
          <div style={{ flex: 1 }}>
            <label htmlFor="impact">Impact</label>
            <select id="impact" value={impact} onChange={(e) => setImpact(e.target.value)}>
              {IMPACTS.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div>
        <label htmlFor="body">Update</label>
        <textarea id="body" required maxLength={10_000} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>

      <div className="row">
        <label>
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Notify subscribers
        </label>
        <label>
          <input type="checkbox" checked={reopen} onChange={(e) => setReopen(e.target.checked)} /> Allow reopening
        </label>
      </div>

      <div>
        <button type="submit" disabled={pending || body.trim() === ''}>
          {pending ? 'Posting...' : 'Post update'}
        </button>
      </div>

      {error ? <div className="notice error">{error}</div> : null}
    </form>
  );
}
