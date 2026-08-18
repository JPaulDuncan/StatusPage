import { describe, expect, it } from 'vitest';
import { componentStatusToImpact, rollup, worstComponentStatus } from '@/lib/domain/status';

describe('worstComponentStatus', () => {
  it('returns operational for an empty set', () => {
    expect(worstComponentStatus([])).toBe('operational');
  });

  it('ranks a real outage above a maintenance window', () => {
    // The interesting case: planned maintenance must never mask an unplanned
    // outage happening at the same time.
    expect(worstComponentStatus(['under_maintenance', 'degraded_performance'])).toBe('degraded_performance');
    expect(worstComponentStatus(['major_outage', 'under_maintenance'])).toBe('major_outage');
  });

  it('picks the most severe of several', () => {
    expect(worstComponentStatus(['operational', 'partial_outage', 'degraded_performance'])).toBe('partial_outage');
  });
});

describe('rollup', () => {
  it('reports all clear when nothing is wrong', () => {
    const result = rollup({ componentStatuses: ['operational'], activeIncidentImpacts: [], maintenanceInProgress: false });
    expect(result.indicator).toBe('none');
    expect(result.description).toBe('All Systems Operational');
  });

  it('escalates on an open incident even when every component looks healthy', () => {
    // An incident is often opened before anyone has decided which component to
    // flip; the banner must not claim everything is fine in the meantime.
    const result = rollup({
      componentStatuses: ['operational', 'operational'],
      activeIncidentImpacts: ['critical'],
      maintenanceInProgress: false,
    });
    expect(result.indicator).toBe('critical');
  });

  it('takes the worse of component health and incident impact', () => {
    const result = rollup({
      componentStatuses: ['major_outage'],
      activeIncidentImpacts: ['minor'],
      maintenanceInProgress: false,
    });
    expect(result.indicator).toBe('critical');
  });

  it('shows maintenance only when nothing else is wrong', () => {
    expect(
      rollup({ componentStatuses: ['operational'], activeIncidentImpacts: [], maintenanceInProgress: true }).indicator,
    ).toBe('maintenance');
    expect(
      rollup({ componentStatuses: ['major_outage'], activeIncidentImpacts: [], maintenanceInProgress: true }).indicator,
    ).toBe('critical');
  });
});

describe('componentStatusToImpact', () => {
  it('maps every status', () => {
    expect(componentStatusToImpact('operational')).toBe('none');
    expect(componentStatusToImpact('degraded_performance')).toBe('minor');
    expect(componentStatusToImpact('partial_outage')).toBe('major');
    expect(componentStatusToImpact('major_outage')).toBe('critical');
    expect(componentStatusToImpact('under_maintenance')).toBe('maintenance');
  });
});
