import Link from 'next/link';
import { formatDate } from '@/lib/format';
import type { IncidentWithDetail } from '@/lib/repo/incidents';

/**
 * The incident/maintenance listing used by the dashboard and by both tables on
 * the incidents page. Only the empty-state wording differs between them, so
 * that is the only thing parameterised.
 */
export function IncidentTable({
  rows,
  empty = 'Nothing here yet.',
}: {
  rows: readonly IncidentWithDetail[];
  empty?: string;
}) {
  if (rows.length === 0) return <div className="body muted">{empty}</div>;

  return (
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Status</th>
          <th>Impact</th>
          <th>Started</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>
              <Link href={`/admin/incidents/${row.id}`}>{row.name}</Link>
            </td>
            <td>{row.status}</td>
            <td>{row.impact}</td>
            <td className="small muted">{formatDate(row.started_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
