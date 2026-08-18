import { INCIDENT_STATUSES, MAINTENANCE_STATUSES, type IncidentStatus, type MaintenanceStatus } from './status';

/**
 * Lifecycle rules.
 *
 * Incidents and maintenance windows move forward, not backward. Enforcing that
 * server-side matters because the API and the MCP server are both driven by
 * automation: a retried webhook or a confused agent should not be able to
 * silently re-open a resolved incident and re-notify every subscriber.
 *
 * Re-opening is still possible -- it just requires an explicit `reopen: true`
 * on the request, so it is a decision rather than an accident.
 */

const INCIDENT_ORDER: IncidentStatus[] = ['investigating', 'identified', 'monitoring', 'resolved', 'postmortem'];
const MAINTENANCE_ORDER: MaintenanceStatus[] = ['scheduled', 'in_progress', 'verifying', 'completed'];

export type AnyStatus = IncidentStatus | MaintenanceStatus;

export function isIncidentStatus(value: string): value is IncidentStatus {
  return (INCIDENT_STATUSES as readonly string[]).includes(value);
}

export function isMaintenanceStatus(value: string): value is MaintenanceStatus {
  return (MAINTENANCE_STATUSES as readonly string[]).includes(value);
}

export interface TransitionCheck {
  ok: boolean;
  reason?: string;
}

export function canTransition(
  kind: 'incident' | 'maintenance',
  from: AnyStatus,
  to: AnyStatus,
  options: { reopen?: boolean } = {},
): TransitionCheck {
  const order: readonly string[] = kind === 'incident' ? INCIDENT_ORDER : MAINTENANCE_ORDER;
  const fromIdx = order.indexOf(from);
  const toIdx = order.indexOf(to);

  if (toIdx === -1) return { ok: false, reason: `"${to}" is not a valid status for a ${kind}.` };
  if (fromIdx === -1) return { ok: false, reason: `The record has an unrecognised current status.` };
  if (toIdx === fromIdx) return { ok: true };

  if (toIdx < fromIdx) {
    // Postmortem -> anything is always backwards; treat it as closed.
    if (from === 'postmortem') return { ok: false, reason: 'A postmortem cannot be moved back to an earlier status.' };
    if (!options.reopen) {
      return {
        ok: false,
        reason: `Moving from "${from}" back to "${to}" reopens this ${kind}. Set reopen=true to confirm.`,
      };
    }
  }
  return { ok: true };
}

export function terminalStatusFor(kind: 'incident' | 'maintenance'): AnyStatus {
  return kind === 'incident' ? 'resolved' : 'completed';
}

export function statusesFor(kind: 'incident' | 'maintenance'): readonly AnyStatus[] {
  return kind === 'incident' ? INCIDENT_ORDER : MAINTENANCE_ORDER;
}
