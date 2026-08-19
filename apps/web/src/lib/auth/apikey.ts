import { randomBytes } from 'node:crypto';
import { query, queryOne } from '@/db/client';
import { newId } from '@/lib/ids';
import { keyedHash, safeEqual } from '@/lib/security/keys';
import { parseScopes, type Scope } from './scopes';

/**
 * Token format:  spk_<prefix>_<secret>
 *
 *   prefix  12 chars  public, indexed, unique -- identifies which row to check
 *   secret  43 chars  256 bits of CSPRNG output, never stored
 *
 * Splitting the token this way means verification is one indexed lookup plus
 * one constant-time comparison. The alternative -- hashing the whole token and
 * scanning -- either needs a full table scan or leaks the hash as a lookup key.
 * The fixed `spk_` prefix exists so secret scanners (and grep) can spot a leaked
 * key in a commit or a log.
 */
const TOKEN_RE = /^spk_([0-9a-z]{12})_([A-Za-z0-9_-]{43})$/;

export interface IssuedKey {
  id: string;
  token: string;
  prefix: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: Scope[];
  expires_at: Date | null;
  revoked_at: Date | null;
}

function randomLower(len: number): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = randomBytes(len);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export async function issueApiKey(input: {
  name: string;
  scopes: Scope[];
  createdBy: string | null;
  description?: string | null;
  expiresAt?: Date | null;
}): Promise<IssuedKey> {
  const id = newId('key');
  const prefix = randomLower(12);
  const secret = randomBytes(32).toString('base64url');
  const token = `spk_${prefix}_${secret}`;

  await query(
    `INSERT INTO api_keys (id, name, prefix, secret_hash, scopes, created_by, description, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, input.name, prefix, keyedHash('api-key', secret), input.scopes, input.createdBy, input.description ?? null, input.expiresAt ?? null],
  );

  // The full token is returned exactly once, here. It is never persisted and
  // never logged; if the operator loses it they mint a new one.
  return { id, token, prefix };
}

/**
 * The public half of a token, if it is even shaped like one.
 *
 * Exposed so the request guard can rate-limit failed presentations per key
 * rather than per client: an attacker grinding one key's secret from a botnet
 * would otherwise get a fresh budget from every address.
 */
export function tokenPrefix(token: string): string | null {
  return TOKEN_RE.exec(token.trim())?.[1] ?? null;
}

export interface VerifiedKey {
  id: string;
  name: string;
  scopes: Scope[];
}

export async function verifyApiKey(token: string): Promise<VerifiedKey | null> {
  const match = TOKEN_RE.exec(token.trim());
  if (!match) return null;
  const [, prefix, secret] = match as unknown as [string, string, string];

  const row = await queryOne<{
    id: string;
    name: string;
    secret_hash: string;
    scopes: string[];
    expires_at: Date | null;
    revoked_at: Date | null;
  }>(
    `SELECT id, name, secret_hash, scopes, expires_at, revoked_at FROM api_keys WHERE prefix = $1`,
    [prefix],
  );
  if (!row) return null;
  if (!safeEqual(row.secret_hash, keyedHash('api-key', secret))) return null;
  if (row.revoked_at) return null;
  if (row.expires_at && row.expires_at.getTime() <= Date.now()) return null;

  // Best-effort usage timestamp; a failure here must not fail the request.
  void query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [row.id]).catch(() => {});

  return { id: row.id, name: row.name, scopes: parseScopes(row.scopes) };
}

export async function revokeApiKey(id: string): Promise<boolean> {
  const rows = await query(`UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [id]);
  return rows.length > 0;
}

export async function listApiKeys(): Promise<
  Array<ApiKeyRecord & { description: string | null; last_used_at: Date | null; created_at: Date }>
> {
  const rows = await query<{
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    description: string | null;
    last_used_at: Date | null;
    expires_at: Date | null;
    revoked_at: Date | null;
    created_at: Date;
  }>(`SELECT id, name, prefix, scopes, description, last_used_at, expires_at, revoked_at, created_at
      FROM api_keys ORDER BY created_at DESC`);
  return rows.map((r) => ({ ...r, scopes: parseScopes(r.scopes) }));
}
