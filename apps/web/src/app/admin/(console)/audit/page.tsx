import { query } from '@/db/client';
import { verifyAuditChain } from '@/lib/audit';
import { formatDate } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function AuditPage() {
  const rows = await query<{
    id: string;
    actor_type: string;
    actor_label: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    outcome: string;
    created_at: Date;
  }>(
    `SELECT id, actor_type, actor_label, action, target_type, target_id, outcome, created_at
       FROM audit_log ORDER BY created_at DESC LIMIT 200`,
  );

  const integrity = await verifyAuditChain();

  return (
    <section className="card">
      <header>
        <span>Audit log (most recent 200)</span>
        <span className={`small ${integrity.ok ? 'muted' : 'outcome-denied'}`}>
          {integrity.ok
            ? `chain verified across ${integrity.checked} entries`
            : `chain broken at ${integrity.brokenAt}: ${integrity.reason}`}
        </span>
      </header>
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="small muted">{formatDate(row.created_at)}</td>
              <td className="small">
                {row.actor_label ?? row.actor_type}
                <div className="muted">{row.actor_type}</div>
              </td>
              <td className="small">
                <code>{row.action}</code>
              </td>
              <td className="small muted">{row.target_id ?? ''}</td>
              <td className={`small ${row.outcome === 'success' ? '' : 'outcome-denied'}`}>{row.outcome}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
