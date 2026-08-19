import { createHmac } from 'node:crypto';
import { query, queryOne, transaction } from '@/db/client';
import { newId } from '@/lib/ids';
import { derivedKey, hashIp } from '@/lib/security/keys';
import { redactSecrets } from '@/lib/security/redact';

/**
 * The audit log is append-only and non-optional: every authenticated mutation
 * writes exactly one row, including the ones that were denied. Denied attempts
 * are the interesting half -- a burst of `denied` rows against one API key is
 * the signal that a leaked credential is being probed.
 *
 * Client IPs are stored as a keyed hash rather than in the clear. That keeps
 * "same actor" analysis possible without turning the audit table into a
 * personal-data liability that has to be scrubbed on request.
 *
 * Rows are chained: each one carries an HMAC over its own contents and the
 * previous row's hash. The key is derived from SECRET_KEY, which lives in the
 * environment rather than the database, so an attacker who reaches Postgres
 * alone cannot edit a row or delete one and then recompute the chain to match.
 * This does not prevent tampering -- nothing stored beside the application can
 * -- but it makes tampering detectable, which is the honest goal.
 */
export type AuditOutcome = 'success' | 'denied' | 'error';

export interface AuditEntry {
  actorType: 'user' | 'api_key' | 'system' | 'anonymous';
  actorId?: string | null;
  actorLabel?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome?: AuditOutcome;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    const row = {
      id: newId('aud'),
      actorType: entry.actorType,
      actorId: entry.actorId ?? null,
      actorLabel: entry.actorLabel ?? null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      outcome: entry.outcome ?? 'success',
      ipHash: hashIp(entry.ip ?? null),
      userAgent: entry.userAgent?.slice(0, 300) ?? null,
      metadata: canonicalJson(sanitizeMetadata(entry.metadata ?? {})),
    };

    await transaction(async (tx) => {
      // Serialises audit writes so the chain has one unambiguous order. An
      // advisory lock rather than a table lock: it costs a single round trip and
      // does not block reads of the log while an incident is being written.
      await tx.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_CHAIN_LOCK]);

      const { rows } = await tx.query<{ entry_hash: string | null }>(
        `SELECT entry_hash FROM audit_log ORDER BY created_at DESC, id DESC LIMIT 1`,
      );
      const prevHash = rows[0]?.entry_hash ?? null;

      await tx.query(
        `INSERT INTO audit_log (id, actor_type, actor_id, actor_label, action, target_type, target_id,
                                outcome, ip_hash, user_agent, metadata, prev_hash, entry_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          row.id,
          row.actorType,
          row.actorId,
          row.actorLabel,
          row.action,
          row.targetType,
          row.targetId,
          row.outcome,
          row.ipHash,
          row.userAgent,
          row.metadata,
          prevHash,
          chainHash(prevHash, row),
        ],
      );
    });
  } catch (err) {
    // An audit write must never take down the operation it is describing, but a
    // silent drop is its own incident -- make it loud in the process log.
    console.error('[audit] failed to persist entry', {
      action: entry.action,
      message: err instanceof Error ? redactSecrets(err.message) : 'unknown',
    });
  }
}

const AUDIT_CHAIN_LOCK = advisoryLockId('statuspage.audit-chain');

/** A stable 32-bit advisory-lock id derived from a name. */
function advisoryLockId(name: string): number {
  const digest = createHmac('sha256', 'advisory-lock').update(name).digest();
  return digest.readInt32BE(0);
}

interface ChainedRow {
  id: string;
  actorType: string;
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: string;
  ipHash: string | null;
  userAgent: string | null;
  metadata: string;
}

/**
 * Deterministic JSON: object keys sorted, no incidental whitespace.
 *
 * Necessary because the metadata column is `jsonb`, and Postgres stores a
 * normalised form -- it reorders keys and re-inserts spacing -- so the text
 * that goes in is not the text that comes back. Hashing the raw JSON.stringify
 * output would therefore report every untampered row as modified. Canonicalising
 * on both sides makes the digest independent of how either side chose to format
 * the same value.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/**
 * The link in the chain.
 *
 * Field values are joined with a separator that cannot occur in them (a NUL is
 * already stripped from every stored string), so no combination of contents can
 * produce the same digest as a different combination -- the classic way a naive
 * concatenation becomes forgeable.
 */
export function chainHash(prevHash: string | null, row: ChainedRow): string {
  const canonical = [
    prevHash ?? '',
    row.id,
    row.actorType,
    row.actorId ?? '',
    row.actorLabel ?? '',
    row.action,
    row.targetType ?? '',
    row.targetId ?? '',
    row.outcome,
    row.ipHash ?? '',
    row.userAgent ?? '',
    row.metadata,
  ].join('\u0000');

  return createHmac('sha256', derivedKey('audit-chain')).update(canonical, 'utf8').digest('base64url');
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  /** Id of the first row whose hash does not match, if any. */
  brokenAt?: string;
  reason?: string;
  /** Rows the sequence says were written but are no longer present. */
  missingFromTail?: number;
}

/**
 * Walks the chain and reports the first row that does not verify.
 *
 * A gap shows up as a mismatch on the row *after* the deletion, because its
 * recorded `prev_hash` no longer matches the row that now precedes it.
 */
export async function verifyAuditChain(limit = 10_000): Promise<ChainVerification> {
  const rows = await query<ChainedRow & { prev_hash: string | null; entry_hash: string | null; metadata: string }>(
    `SELECT id, actor_type AS "actorType", actor_id AS "actorId", actor_label AS "actorLabel",
            action, target_type AS "targetType", target_id AS "targetId", outcome,
            ip_hash AS "ipHash", user_agent AS "userAgent", metadata::text AS metadata,
            prev_hash, entry_hash
       FROM audit_log ORDER BY created_at ASC, id ASC LIMIT $1`,
    [limit],
  );

  // Tail truncation leaves a shorter chain that is internally consistent, so
  // the chain alone cannot see it. The sequence can: it never rolls back, so
  // after a deletion its last_value stays ahead of the highest surviving row.
  const counters = await queryOne<{ highest: string | null; issued: string | null }>(
    `SELECT (SELECT MAX(seq)::text FROM audit_log) AS highest,
            (SELECT last_value::text FROM audit_log_seq) AS issued`,
  );
  const highest = Number(counters?.highest ?? 0);
  const issued = Number(counters?.issued ?? 0);
  // A freshly created sequence reports last_value = 1 before its first use, so
  // only treat a gap as real once at least one row exists.
  const missingFromTail = highest > 0 && issued > highest ? issued - highest : 0;

  let expectedPrev: string | null = null;
  let checked = 0;

  for (const row of rows) {
    // Rows written before the chain existed carry no hash; they are the
    // starting point rather than a failure.
    if (row.entry_hash === null) {
      expectedPrev = null;
      continue;
    }
    if (row.prev_hash !== expectedPrev) {
      return { ok: false, checked, brokenAt: row.id, reason: 'previous-hash mismatch: a row was removed or reordered' };
    }
    // The stored metadata is re-canonicalised, for the reason canonicalJson
    // explains: jsonb hands back its own formatting, not ours.
    const rehashed = chainHash(row.prev_hash, { ...row, metadata: canonicalJson(safeParse(row.metadata)) });
    if (rehashed !== row.entry_hash) {
      return { ok: false, checked, brokenAt: row.id, reason: 'entry hash mismatch: a row was modified' };
    }
    expectedPrev = row.entry_hash;
    checked += 1;
  }

  if (missingFromTail > 0) {
    return {
      ok: false,
      checked,
      reason: `the sequence has issued ${issued} entries but the highest present is ${highest}: entries were removed from the end`,
      missingFromTail,
    };
  }

  return { ok: true, checked };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Unparseable metadata is itself a sign something is wrong; return a value
    // that cannot match any canonical form so the row is flagged.
    return { __unparseable: text };
  }
}

/**
 * Metadata is developer-supplied but often contains request payloads. Cap the
 * size, drop obviously sensitive keys, and redact secret-shaped strings so the
 * audit log never becomes the place a token ends up in plaintext.
 */
const FORBIDDEN_KEYS = /^(password|token|secret|authorization|cookie|api_key|apikey)$/i;

function sanitizeMetadata(input: Record<string, unknown>, depth = 0): Record<string, unknown> {
  if (depth > 3) return {};
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count++ >= 32) break;
    if (FORBIDDEN_KEYS.test(key)) {
      out[key] = '[redacted]';
      continue;
    }
    if (typeof value === 'string') out[key] = redactSecrets(value.slice(0, 500));
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
    else if (Array.isArray(value)) out[key] = value.slice(0, 20).map((v) => (typeof v === 'string' ? redactSecrets(v.slice(0, 200)) : v));
    else if (typeof value === 'object') out[key] = sanitizeMetadata(value as Record<string, unknown>, depth + 1);
  }
  return out;
}
