import { describe, expect, it } from 'vitest';
import { computeDailyUptime, overallUptime } from '@/lib/domain/uptime';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('computeDailyUptime', () => {
  it('reports a perfect day when nothing changed', () => {
    const days = computeDailyUptime([], { from: day('2026-01-01'), to: day('2026-01-02') });
    expect(days).toHaveLength(1);
    expect(days[0]?.uptime).toBe(1);
    expect(days[0]?.worstStatus).toBe('operational');
  });

  it('charges a major outage against the day it happened', () => {
    const days = computeDailyUptime(
      [
        { status: 'major_outage', changedAt: new Date('2026-01-01T06:00:00Z') },
        { status: 'operational', changedAt: new Date('2026-01-01T12:00:00Z') },
      ],
      { from: day('2026-01-01'), to: day('2026-01-02') },
    );
    // Six hours down out of twenty-four.
    expect(days[0]?.uptime).toBeCloseTo(0.75, 5);
    expect(days[0]?.downSeconds).toBe(6 * 3600);
    expect(days[0]?.worstStatus).toBe('major_outage');
  });

  it('counts a partial outage as half down', () => {
    const days = computeDailyUptime([{ status: 'partial_outage', changedAt: new Date('2026-01-01T12:00:00Z') }], {
      from: day('2026-01-01'),
      to: day('2026-01-02'),
    });
    // Twelve hours at full credit plus twelve at half credit: 0.5 + 0.25.
    expect(days[0]?.uptime).toBeCloseTo(0.75, 5);
    expect(days[0]?.downSeconds).toBe(6 * 3600);
  });

  it('excludes maintenance instead of counting it as up', () => {
    const days = computeDailyUptime(
      [
        { status: 'under_maintenance', changedAt: new Date('2026-01-01T00:00:00Z') },
        { status: 'operational', changedAt: new Date('2026-01-01T06:00:00Z') },
      ],
      { from: day('2026-01-01'), to: day('2026-01-02') },
    );
    expect(days[0]?.excludedSeconds).toBe(6 * 3600);
    // The remaining eighteen hours were fully operational, so the day scores 100%.
    expect(days[0]?.uptime).toBe(1);
  });

  it('carries the status in effect before the window into the first day', () => {
    const days = computeDailyUptime([{ status: 'major_outage', changedAt: new Date('2025-12-30T00:00:00Z') }], {
      from: day('2026-01-01'),
      to: day('2026-01-02'),
      initialStatus: 'operational',
    });
    expect(days[0]?.uptime).toBe(0);
  });

  it('spans multiple days', () => {
    const days = computeDailyUptime(
      [
        { status: 'major_outage', changedAt: new Date('2026-01-01T12:00:00Z') },
        { status: 'operational', changedAt: new Date('2026-01-02T12:00:00Z') },
      ],
      { from: day('2026-01-01'), to: day('2026-01-04') },
    );
    expect(days).toHaveLength(3);
    expect(days[0]?.uptime).toBeCloseTo(0.5, 5);
    expect(days[1]?.uptime).toBeCloseTo(0.5, 5);
    expect(days[2]?.uptime).toBe(1);
    expect(overallUptime(days)).toBeCloseTo((0.5 + 0.5 + 1) / 3, 5);
  });
});
