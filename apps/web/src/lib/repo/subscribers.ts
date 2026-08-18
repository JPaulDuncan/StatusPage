import { query, queryOne } from '@/db/client';
import { newId } from '@/lib/ids';
import { encryptSecret } from '@/lib/security/encryption';
import { keyedHash, randomToken } from '@/lib/security/keys';

export interface SubscriberRecord {
  id: string;
  kind: 'email' | 'webhook';
  endpoint: string;
  component_ids: string[];
  confirmed_at: Date | null;
  quarantined_at: Date | null;
  created_at: Date;
}

export interface CreatedSubscriber {
  id: string;
  /** Present only for a brand-new email subscriber that still needs to confirm. */
  confirmationToken?: string;
  unsubscribeToken: string;
  /** Present only for a brand-new webhook subscriber. Shown once. */
  signingSecret?: string;
  alreadyExisted: boolean;
}

/**
 * Subscription creation is deliberately idempotent and silent about prior
 * state.
 *
 * Two abuse cases drive this. First, a status page's subscribe form is an open
 * "send mail to this address" endpoint, so an unconfirmed address gets exactly
 * one confirmation mail and nothing else. Second, telling an anonymous caller
 * "that address is already subscribed" turns the form into a membership oracle;
 * the caller gets the same response either way and the caller-visible result
 * carries no tokens for a pre-existing subscription.
 */
export async function subscribeEmail(input: {
  pageId: string;
  email: string;
  componentIds: readonly string[];
  ipHash: string | null;
}): Promise<CreatedSubscriber> {
  const existing = await queryOne<{ id: string; confirmed_at: Date | null }>(
    `SELECT id, confirmed_at FROM subscribers WHERE page_id = $1 AND kind = 'email' AND endpoint = $2`,
    [input.pageId, input.email],
  );

  if (existing) {
    if (existing.confirmed_at) {
      return { id: existing.id, unsubscribeToken: '', alreadyExisted: true };
    }
    // Unconfirmed: re-issue the confirmation token so a lost email is
    // recoverable, without creating a second row.
    const confirmationToken = randomToken(32);
    await query(`UPDATE subscribers SET confirmation_hash = $2 WHERE id = $1`, [
      existing.id,
      keyedHash('confirmation', confirmationToken),
    ]);
    return { id: existing.id, confirmationToken, unsubscribeToken: '', alreadyExisted: true };
  }

  const id = newId('sub');
  const confirmationToken = randomToken(32);
  const unsubscribeToken = randomToken(32);

  await query(
    `INSERT INTO subscribers (id, page_id, kind, endpoint, component_ids, confirmation_hash, unsubscribe_hash, unsubscribe_enc, created_ip_hash)
     VALUES ($1, $2, 'email', $3, $4, $5, $6, $7, $8)`,
    [
      id,
      input.pageId,
      input.email,
      input.componentIds,
      keyedHash('confirmation', confirmationToken),
      keyedHash('unsubscribe', unsubscribeToken),
      encryptSecret(unsubscribeToken),
      input.ipHash,
    ],
  );

  return { id, confirmationToken, unsubscribeToken, alreadyExisted: false };
}

export async function subscribeWebhook(input: {
  pageId: string;
  endpoint: string;
  componentIds: readonly string[];
  ipHash: string | null;
}): Promise<CreatedSubscriber> {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM subscribers WHERE page_id = $1 AND kind = 'webhook' AND endpoint = $2`,
    [input.pageId, input.endpoint],
  );
  if (existing) return { id: existing.id, unsubscribeToken: '', alreadyExisted: true };

  const id = newId('sub');
  const unsubscribeToken = randomToken(32);
  const signingSecret = randomToken(32);

  await query(
    `INSERT INTO subscribers (id, page_id, kind, endpoint, component_ids, signing_secret_enc, unsubscribe_hash, unsubscribe_enc, confirmed_at, created_ip_hash)
     VALUES ($1, $2, 'webhook', $3, $4, $5, $6, $7, now(), $8)`,
    [
      id,
      input.pageId,
      input.endpoint,
      input.componentIds,
      encryptSecret(signingSecret),
      keyedHash('unsubscribe', unsubscribeToken),
      encryptSecret(unsubscribeToken),
      input.ipHash,
    ],
  );

  return { id, unsubscribeToken, signingSecret, alreadyExisted: false };
}

export async function confirmSubscriber(token: string): Promise<boolean> {
  const rows = await query(
    `UPDATE subscribers SET confirmed_at = now(), confirmation_hash = NULL
      WHERE confirmation_hash = $1 AND confirmed_at IS NULL RETURNING id`,
    [keyedHash('confirmation', token)],
  );
  return rows.length > 0;
}

export async function unsubscribeByToken(token: string): Promise<boolean> {
  const rows = await query(`DELETE FROM subscribers WHERE unsubscribe_hash = $1 RETURNING id`, [
    keyedHash('unsubscribe', token),
  ]);
  return rows.length > 0;
}

export async function listSubscribers(pageId: string, limit: number, offset: number): Promise<SubscriberRecord[]> {
  return query<SubscriberRecord>(
    `SELECT id, kind, endpoint, component_ids, confirmed_at, quarantined_at, created_at
       FROM subscribers WHERE page_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [pageId, limit, offset],
  );
}

export async function countSubscribers(pageId: string): Promise<number> {
  const row = await queryOne<{ count: string }>(`SELECT COUNT(*)::text AS count FROM subscribers WHERE page_id = $1`, [pageId]);
  return Number(row?.count ?? 0);
}

export async function deleteSubscriber(pageId: string, id: string): Promise<boolean> {
  const rows = await query(`DELETE FROM subscribers WHERE page_id = $1 AND id = $2 RETURNING id`, [pageId, id]);
  return rows.length > 0;
}

/**
 * Fan-out for one incident update. Only confirmed, non-quarantined subscribers
 * whose component filter matches are enqueued; an empty filter means "all
 * components".
 */
export async function enqueueDeliveries(input: {
  pageId: string;
  incidentUpdateId: string;
  componentIds: readonly string[];
}): Promise<number> {
  const rows = await query<{ id: string }>(
    `INSERT INTO notification_deliveries (id, subscriber_id, incident_update_id)
     SELECT 'dlv_' || substr(md5(random()::text || s.id), 1, 24), s.id, $2
       FROM subscribers s
      WHERE s.page_id = $1
        AND s.confirmed_at IS NOT NULL
        AND s.quarantined_at IS NULL
        AND (
          cardinality(s.component_ids) = 0
          OR cardinality($3::text[]) = 0
          OR s.component_ids && $3::text[]
        )
     ON CONFLICT (subscriber_id, incident_update_id) DO NOTHING
     RETURNING id`,
    [input.pageId, input.incidentUpdateId, input.componentIds],
  );
  return rows.length;
}
