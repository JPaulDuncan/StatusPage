import { query } from '@/db/client';
import { newId } from '@/lib/ids';
import { hashIp } from '@/lib/security/keys';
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
    await query(
      `INSERT INTO audit_log (id, actor_type, actor_id, actor_label, action, target_type, target_id, outcome, ip_hash, user_agent, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        newId('aud'),
        entry.actorType,
        entry.actorId ?? null,
        entry.actorLabel ?? null,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.outcome ?? 'success',
        hashIp(entry.ip ?? null),
        entry.userAgent?.slice(0, 300) ?? null,
        JSON.stringify(sanitizeMetadata(entry.metadata ?? {})),
      ],
    );
  } catch (err) {
    // An audit write must never take down the operation it is describing, but a
    // silent drop is its own incident -- make it loud in the process log.
    console.error('[audit] failed to persist entry', {
      action: entry.action,
      message: err instanceof Error ? redactSecrets(err.message) : 'unknown',
    });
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
