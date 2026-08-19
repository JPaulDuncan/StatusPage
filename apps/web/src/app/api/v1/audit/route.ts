import { z } from 'zod';
import { query } from '@/db/client';
import { guard } from '@/lib/http/guard';
import { handler, json, parseQuery } from '@/lib/http/respond';
import { verifyAuditChain } from '@/lib/audit';
import { paginationSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const auditQuerySchema = paginationSchema.extend({
  action: z.string().max(64).optional(),
  outcome: z.enum(['success', 'denied', 'error']).optional(),
});

export const GET = handler(async (request) => {
  await guard(request, { scope: 'audit:read', mutating: false });
  const q = parseQuery(request, auditQuerySchema);

  const conditions: string[] = ['TRUE'];
  const params: unknown[] = [];
  if (q.action) {
    params.push(q.action);
    conditions.push(`action = $${params.length}`);
  }
  if (q.outcome) {
    params.push(q.outcome);
    conditions.push(`outcome = $${params.length}`);
  }

  const rows = await query<{
    id: string;
    actor_type: string;
    actor_label: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    outcome: string;
    metadata: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT id, actor_type, actor_label, action, target_type, target_id, outcome, metadata, created_at
       FROM audit_log WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, q.per_page, (q.page - 1) * q.per_page],
  );

  // Reported alongside the entries so a reader can see at a glance whether the
  // log they are looking at is intact, rather than having to know to ask.
  const integrity = await verifyAuditChain();

  return json({
    integrity: integrity.ok
      ? { verified: true, entries_checked: integrity.checked }
      : { verified: false, entries_checked: integrity.checked, broken_at: integrity.brokenAt, reason: integrity.reason },
    entries: rows.map((r) => ({
      id: r.id,
      actor: { type: r.actor_type, label: r.actor_label },
      action: r.action,
      target: r.target_type ? { type: r.target_type, id: r.target_id } : null,
      outcome: r.outcome,
      metadata: r.metadata,
      created_at: r.created_at.toISOString(),
      // ip_hash is deliberately not serialised: it is a correlation key for
      // operators reading the table, not a field for API consumers.
    })),
    pagination: { page: q.page, per_page: q.per_page },
  });
});
