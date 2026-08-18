import type { ComponentStatus } from './status';

/**
 * Uptime is computed from the append-only `component_events` stream rather than
 * from a stored percentage. A derived number can be recomputed after a
 * back-dated correction; a stored one silently keeps whatever was wrong.
 *
 * Weighting (documented because every status page picks differently, and an
 * undocumented choice is indistinguishable from a bug):
 *
 *   operational           counts as up
 *   degraded_performance  counts as up      -- slow is not down
 *   partial_outage        counts as 50% up  -- some users served
 *   major_outage          counts as down
 *   under_maintenance     excluded from both numerator and denominator
 *
 * Excluding maintenance is the convention operators expect: a planned window
 * announced in advance should not burn the same budget as an unplanned outage.
 * The excluded seconds are returned so the UI can show them honestly rather
 * than making a day look artificially perfect.
 */
const UP_WEIGHT: Record<ComponentStatus, number | null> = {
  operational: 1,
  degraded_performance: 1,
  partial_outage: 0.5,
  major_outage: 0,
  under_maintenance: null, // excluded
};

export interface StatusEvent {
  status: ComponentStatus;
  changedAt: Date;
}

export interface DayUptime {
  /** ISO date, UTC. */
  date: string;
  /** 0..1, or null when the whole day was excluded (maintenance) or unknown. */
  uptime: number | null;
  worstStatus: ComponentStatus;
  excludedSeconds: number;
  downSeconds: number;
}

export interface UptimeOptions {
  /** Status in effect immediately before `from`. Defaults to operational. */
  initialStatus?: ComponentStatus;
  /** Inclusive start of the window (UTC midnight). */
  from: Date;
  /** Exclusive end of the window. */
  to: Date;
}

const DAY_MS = 86_400_000;

export function computeDailyUptime(events: readonly StatusEvent[], options: UptimeOptions): DayUptime[] {
  const { from, to } = options;
  const ordered = [...events].sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());

  // Everything before the window collapses into the status in effect at `from`.
  let current: ComponentStatus = options.initialStatus ?? 'operational';
  let cursor = 0;
  while (cursor < ordered.length && (ordered[cursor] as StatusEvent).changedAt.getTime() <= from.getTime()) {
    current = (ordered[cursor] as StatusEvent).status;
    cursor += 1;
  }

  const days: DayUptime[] = [];
  const startOfFirstDay = utcMidnight(from);

  for (let dayStart = startOfFirstDay.getTime(); dayStart < to.getTime(); dayStart += DAY_MS) {
    const dayEnd = Math.min(dayStart + DAY_MS, to.getTime());
    const windowStart = Math.max(dayStart, from.getTime());

    const seconds = new Map<ComponentStatus, number>();
    let segmentStart = windowStart;
    let worst: ComponentStatus = current;

    while (cursor < ordered.length && (ordered[cursor] as StatusEvent).changedAt.getTime() < dayEnd) {
      const event = ordered[cursor] as StatusEvent;
      const at = Math.max(event.changedAt.getTime(), windowStart);
      addSeconds(seconds, current, (at - segmentStart) / 1000);
      worst = worseOf(worst, current);
      current = event.status;
      segmentStart = at;
      cursor += 1;
    }
    addSeconds(seconds, current, (dayEnd - segmentStart) / 1000);
    worst = worseOf(worst, current);

    days.push(summarise(new Date(dayStart), seconds, worst));
  }

  return days;
}

function summarise(day: Date, seconds: Map<ComponentStatus, number>, worst: ComponentStatus): DayUptime {
  let weighted = 0;
  let counted = 0;
  let excluded = 0;
  let down = 0;

  for (const [status, secs] of seconds) {
    const weight = UP_WEIGHT[status];
    if (weight === null) {
      excluded += secs;
      continue;
    }
    counted += secs;
    weighted += secs * weight;
    down += secs * (1 - weight);
  }

  return {
    date: day.toISOString().slice(0, 10),
    uptime: counted > 0 ? weighted / counted : null,
    worstStatus: worst,
    excludedSeconds: Math.round(excluded),
    downSeconds: Math.round(down),
  };
}

function addSeconds(map: Map<ComponentStatus, number>, status: ComponentStatus, secs: number): void {
  if (secs <= 0) return;
  map.set(status, (map.get(status) ?? 0) + secs);
}

const SEVERITY: Record<ComponentStatus, number> = {
  operational: 0,
  under_maintenance: 1,
  degraded_performance: 2,
  partial_outage: 3,
  major_outage: 4,
};

function worseOf(a: ComponentStatus, b: ComponentStatus): ComponentStatus {
  return SEVERITY[b] > SEVERITY[a] ? b : a;
}

export function utcMidnight(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Aggregate a set of days into one headline percentage. */
export function overallUptime(days: readonly DayUptime[]): number | null {
  const scored = days.filter((d) => d.uptime !== null);
  if (scored.length === 0) return null;
  return scored.reduce((sum, d) => sum + (d.uptime ?? 0), 0) / scored.length;
}
