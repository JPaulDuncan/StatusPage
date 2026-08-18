import type { DayUptime } from '@/lib/domain/uptime';

/**
 * Ninety little bars, one per day.
 *
 * Rendered as plain elements with a `title` rather than a chart library: the
 * whole point of this page is that it stays up and renders fast when the rest
 * of the platform is on fire, and a charting bundle is a lot of JavaScript to
 * ship for something a flexbox row does.
 */
export function UptimeBar({ days, uptime }: { days: DayUptime[]; uptime: number | null }) {
  return (
    <div className="uptime">
      <div className="uptime-bars">
        {days.map((day) => (
          <span
            key={day.date}
            data-status={day.uptime === null ? 'unknown' : day.worstStatus}
            title={`${day.date}: ${day.uptime === null ? 'no data' : `${(day.uptime * 100).toFixed(2)}% uptime`}`}
          />
        ))}
      </div>
      <div className="uptime-legend">
        <span>{days.length} days ago</span>
        <span>{uptime === null ? 'No data' : `${(uptime * 100).toFixed(2)}% uptime`}</span>
        <span>Today</span>
      </div>
    </div>
  );
}
