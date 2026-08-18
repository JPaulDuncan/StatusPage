import Link from 'next/link';
import { INCIDENT_STATUS_LABELS } from '@/lib/domain/status';
import { renderMarkdown } from '@/lib/security/markdown';
import type { IncidentWithDetail } from '@/lib/repo/incidents';

export function IncidentCard({ incident, linkTitle = true }: { incident: IncidentWithDetail; linkTitle?: boolean }) {
  return (
    <article className="incident">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>
          {linkTitle ? <Link href={`/incidents/${incident.id}`}>{incident.name}</Link> : incident.name}
        </h3>
        <span className="impact" data-impact={incident.impact}>
          {incident.impact}
        </span>
      </div>

      {incident.scheduled_for ? (
        <p className="small muted">
          Scheduled {formatDate(incident.scheduled_for)}
          {incident.scheduled_until ? ` until ${formatDate(incident.scheduled_until)}` : ''}
        </p>
      ) : null}

      {incident.updates.map((update) => (
        <div className="update" key={update.id}>
          <div className="head">
            {INCIDENT_STATUS_LABELS[update.status as keyof typeof INCIDENT_STATUS_LABELS] ?? update.status}
            <span className="time">{formatDate(update.display_at)}</span>
          </div>
          {/* Bodies are rendered through the restricted Markdown subset -- never
              as raw HTML. See lib/security/markdown.tsx. */}
          {renderMarkdown(update.body)}
        </div>
      ))}
    </article>
  );
}

export function formatDate(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date) + ' UTC';
}
