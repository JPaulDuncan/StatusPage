/**
 * Status vocabulary and rollup rules.
 *
 * These mirror the vocabulary the industry converged on (operational ->
 * degraded -> partial outage -> major outage, plus maintenance), because
 * subscribers, dashboards and on-call runbooks already speak it.
 */

export const COMPONENT_STATUSES = [
  'operational',
  'under_maintenance',
  'degraded_performance',
  'partial_outage',
  'major_outage',
] as const;
export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved', 'postmortem'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const MAINTENANCE_STATUSES = ['scheduled', 'in_progress', 'verifying', 'completed'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

export const IMPACTS = ['none', 'minor', 'major', 'critical', 'maintenance'] as const;
export type Impact = (typeof IMPACTS)[number];

export const INDICATORS = ['none', 'maintenance', 'minor', 'major', 'critical'] as const;
export type Indicator = (typeof INDICATORS)[number];

/**
 * Severity ordering used by the rollup. Maintenance sits *below* every genuine
 * degradation: a planned window should never mask a real outage happening at
 * the same time.
 */
const COMPONENT_SEVERITY: Record<ComponentStatus, number> = {
  operational: 0,
  under_maintenance: 1,
  degraded_performance: 2,
  partial_outage: 3,
  major_outage: 4,
};

const IMPACT_SEVERITY: Record<Impact, number> = {
  none: 0,
  maintenance: 1,
  minor: 2,
  major: 3,
  critical: 4,
};

export function worstComponentStatus(statuses: readonly ComponentStatus[]): ComponentStatus {
  let worst: ComponentStatus = 'operational';
  for (const s of statuses) if (COMPONENT_SEVERITY[s] > COMPONENT_SEVERITY[worst]) worst = s;
  return worst;
}

export function componentStatusToImpact(status: ComponentStatus): Impact {
  switch (status) {
    case 'operational':
      return 'none';
    case 'under_maintenance':
      return 'maintenance';
    case 'degraded_performance':
      return 'minor';
    case 'partial_outage':
      return 'major';
    case 'major_outage':
      return 'critical';
  }
}

export function worstImpact(impacts: readonly Impact[]): Impact {
  let worst: Impact = 'none';
  for (const i of impacts) if (IMPACT_SEVERITY[i] > IMPACT_SEVERITY[worst]) worst = i;
  return worst;
}

export interface RollupInput {
  componentStatuses: readonly ComponentStatus[];
  /** Impacts of incidents that are currently unresolved. */
  activeIncidentImpacts: readonly Impact[];
  /** True when at least one maintenance window is in progress. */
  maintenanceInProgress: boolean;
}

export interface Rollup {
  indicator: Indicator;
  description: string;
}

/**
 * The overall page indicator.
 *
 * Derived from component health *and* open incidents, not just components:
 * an incident can be real ("elevated error rates, cause unknown") before anyone
 * has decided which component to flip, and the banner should not claim
 * "All Systems Operational" while an investigation is open.
 */
export function rollup(input: RollupInput): Rollup {
  const fromComponents = componentStatusToImpact(worstComponentStatus(input.componentStatuses));
  const fromIncidents = worstImpact(input.activeIncidentImpacts);
  let impact = worstImpact([fromComponents, fromIncidents]);

  if (impact === 'none' && input.maintenanceInProgress) impact = 'maintenance';

  const indicator: Indicator = impact === 'none' ? 'none' : impact;
  return { indicator, description: INDICATOR_DESCRIPTIONS[indicator] };
}

export const INDICATOR_DESCRIPTIONS: Record<Indicator, string> = {
  none: 'All Systems Operational',
  maintenance: 'Scheduled Maintenance In Progress',
  minor: 'Minor Service Outage',
  major: 'Partial System Outage',
  critical: 'Major Service Outage',
};

export const COMPONENT_STATUS_LABELS: Record<ComponentStatus, string> = {
  operational: 'Operational',
  under_maintenance: 'Under Maintenance',
  degraded_performance: 'Degraded Performance',
  partial_outage: 'Partial Outage',
  major_outage: 'Major Outage',
};

export const INCIDENT_STATUS_LABELS: Record<IncidentStatus | MaintenanceStatus, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
  postmortem: 'Postmortem',
  scheduled: 'Scheduled',
  in_progress: 'In Progress',
  verifying: 'Verifying',
  completed: 'Completed',
};

export function isTerminalStatus(status: string): boolean {
  return status === 'resolved' || status === 'completed' || status === 'postmortem';
}
