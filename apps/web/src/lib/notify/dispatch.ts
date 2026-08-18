import { query, queryOne } from '@/db/client';
import { env } from '@/lib/env';
import { decryptSecret } from '@/lib/security/encryption';
import { redactSecrets } from '@/lib/security/redact';
import { sendMail } from './mailer';
import { deliverWebhook } from './webhook';

/**
 * Drains the notification queue.
 *
 * Notifications are never sent inline with the request that created an incident
 * update. A subscriber's endpoint can be slow, hostile, or simply down, and an
 * operator posting "we are investigating" during an outage must not wait on it
 * -- or, worse, get a 500 and assume the update failed.
 *
 * Invoked either by the container's background loop or, on a serverless
 * deployment, by a scheduled POST to /api/v1/jobs/dispatch.
 */

const BATCH_SIZE = 50;
const MAX_ATTEMPTS = 6;

export interface DispatchSummary {
  claimed: number;
  sent: number;
  failed: number;
  dropped: number;
}

interface DeliveryRow {
  id: string;
  attempts: number;
  subscriber_id: string;
  kind: 'email' | 'webhook';
  endpoint: string;
  signing_secret_enc: string | null;
  unsubscribe_enc: string;
  incident_id: string;
  incident_name: string;
  incident_kind: string;
  incident_status: string;
  update_body: string;
  update_id: string;
  display_at: Date;
}

export async function dispatchPending(limit = BATCH_SIZE): Promise<DispatchSummary> {
  // SKIP LOCKED lets several workers (or several serverless invocations) drain
  // the same queue without either double-sending or serialising on one row.
  const claimed = await query<DeliveryRow>(
    `WITH candidates AS (
       SELECT id FROM notification_deliveries
        WHERE state = 'pending' AND next_attempt_at <= now()
        ORDER BY next_attempt_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
     ), bumped AS (
       UPDATE notification_deliveries d
          SET attempts = d.attempts + 1,
              next_attempt_at = now() + interval '5 minutes'
         FROM candidates c
        WHERE d.id = c.id
       RETURNING d.id, d.attempts, d.subscriber_id, d.incident_update_id
     )
     SELECT b.id, b.attempts, s.id AS subscriber_id, s.kind, s.endpoint,
            s.signing_secret_enc, s.unsubscribe_enc,
            i.id AS incident_id, i.name AS incident_name, i.kind AS incident_kind,
            iu.status AS incident_status, iu.body AS update_body, iu.id AS update_id,
            iu.display_at
       FROM bumped b
       JOIN subscribers s ON s.id = b.subscriber_id
       JOIN incident_updates iu ON iu.id = b.incident_update_id
       JOIN incidents i ON i.id = iu.incident_id`,
    [limit],
  );

  const summary: DispatchSummary = { claimed: claimed.length, sent: 0, failed: 0, dropped: 0 };

  for (const row of claimed) {
    try {
      await deliverOne(row);
      await query(`UPDATE notification_deliveries SET state = 'sent', last_error = NULL WHERE id = $1`, [row.id]);
      summary.sent += 1;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : 'unknown error').slice(0, 300);
      if (row.attempts >= MAX_ATTEMPTS) {
        await query(`UPDATE notification_deliveries SET state = 'failed', last_error = $2 WHERE id = $1`, [row.id, message]);
        // Persistently failing endpoints are quarantined rather than retried
        // forever: an abandoned webhook should stop costing us a request per
        // incident update indefinitely.
        await query(
          `UPDATE subscribers SET failure_count = failure_count + 1,
                  quarantined_at = CASE WHEN failure_count + 1 >= 10 THEN now() ELSE quarantined_at END
            WHERE id = $1`,
          [row.subscriber_id],
        );
        summary.dropped += 1;
      } else {
        // Exponential backoff with a ceiling: 1, 2, 4, 8, 16, 30 minutes.
        const delayMinutes = Math.min(30, 2 ** row.attempts);
        await query(
          `UPDATE notification_deliveries
              SET last_error = $2, next_attempt_at = now() + ($3 || ' minutes')::interval
            WHERE id = $1`,
          [row.id, message, String(delayMinutes)],
        );
        summary.failed += 1;
      }
    }
  }

  return summary;
}

async function deliverOne(row: DeliveryRow): Promise<void> {
  const base = env().APP_URL.replace(/\/$/, '');
  const incidentUrl = `${base}/incidents/${row.incident_id}`;

  if (row.kind === 'email') {
    const label = row.incident_kind === 'maintenance' ? 'Maintenance' : 'Incident';
    await sendMail({
      to: row.endpoint,
      subject: `[${label}] ${row.incident_name} - ${row.incident_status}`,
      text: [
        `${row.incident_name}`,
        `Status: ${row.incident_status}`,
        '',
        row.update_body,
        '',
        `View: ${incidentUrl}`,
        '',
        // One-click unsubscribe. The token is per-subscriber and unguessable,
        // so the link works without a login -- which is the point: forcing a
        // recipient to authenticate in order to stop receiving mail is how you
        // get marked as spam.
        `Unsubscribe: ${base}/subscribe/unsubscribe?token=${encodeURIComponent(decryptSecret(row.unsubscribe_enc))}`,
      ].join('\n'),
    });
    return;
  }

  if (!row.signing_secret_enc) throw new Error('webhook subscriber has no signing secret');
  const result = await deliverWebhook({
    endpoint: row.endpoint,
    secret: decryptSecret(row.signing_secret_enc),
    deliveryId: row.id,
    payload: {
      type: row.incident_kind === 'maintenance' ? 'maintenance.update' : 'incident.update',
      delivered_at: new Date().toISOString(),
      incident: {
        id: row.incident_id,
        name: row.incident_name,
        status: row.incident_status,
        url: incidentUrl,
      },
      update: {
        id: row.update_id,
        body: row.update_body,
        display_at: row.display_at.toISOString(),
      },
    },
  });
  if (!result.ok) throw new Error(result.error ?? `delivery failed with status ${result.status}`);
}

export async function pendingDeliveryCount(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM notification_deliveries WHERE state = 'pending'`,
  );
  return Number(row?.count ?? 0);
}
