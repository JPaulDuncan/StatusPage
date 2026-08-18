/**
 * Redaction helpers for anything that leaves the trust boundary of the admin
 * console -- API responses to non-admin scopes, audit metadata, and especially
 * MCP tool output, which is fed verbatim into a model's context and from there
 * potentially into a chat transcript, a log aggregator, or a screenshot.
 */

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = local.slice(0, 1);
  return `${head}${'*'.repeat(Math.max(2, local.length - 1))}@${domain}`;
}

export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/...`;
  } catch {
    return '***';
  }
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/spk_[0-9a-z]{12}_[A-Za-z0-9_-]{43}/g, 'spk_[redacted]'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, 'Bearer [redacted]'],
  [/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://[redacted]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email redacted]'],
];

/** Last line of defence for log lines and error strings. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [re, replacement] of SECRET_PATTERNS) out = out.replace(re, replacement);
  return out;
}
