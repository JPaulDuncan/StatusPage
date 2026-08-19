'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/app/api-client';
import { describeError } from '@/app/errors';
import { COMPONENT_STATUSES, COMPONENT_STATUS_LABELS, type ComponentStatus } from '@/lib/domain/status';

interface Row {
  id: string;
  name: string;
  status: ComponentStatus;
}

/**
 * Inline status switching for each component.
 *
 * Every change goes through PATCH /api/v1/components/:id -- the same endpoint an
 * API key or the MCP server uses. The admin console gets no private back door,
 * so a rule enforced for automation is enforced for humans too.
 */
export function ComponentStatusControls({ components }: { components: Row[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function setStatus(id: string, status: ComponentStatus) {
    setBusy(id);
    setError(null);
    try {
      await apiFetch(`/api/v1/components/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      router.refresh();
    } catch (err) {
      setError(describeError(err, 'Update failed.'));
    } finally {
      setBusy(null);
    }
  }

  if (components.length === 0) {
    return <p className="muted">No components yet. Add one on the Components page.</p>;
  }

  return (
    <div className="stack">
      {error ? <div className="notice error">{error}</div> : null}
      <table>
        <tbody>
          {components.map((component) => (
            <tr key={component.id}>
              <td>{component.name}</td>
              <td className="control-cell">
                <select
                  aria-label={`Status for ${component.name}`}
                  value={component.status}
                  disabled={busy === component.id}
                  onChange={(e) => setStatus(component.id, e.target.value as ComponentStatus)}
                >
                  {COMPONENT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {COMPONENT_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
