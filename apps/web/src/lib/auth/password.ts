import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * scrypt from Node's standard library rather than argon2/bcrypt from npm.
 *
 * The tradeoff is deliberate: argon2id is the stronger primitive, but it is a
 * native addon that has to compile in every build environment. scrypt at these
 * parameters (N=2^15, r=8, p=1 -- roughly 32 MiB and ~100 ms per hash) is well
 * inside current guidance and keeps the dependency surface of the auth path at
 * zero third-party packages. Parameters are stored in the hash string, so they
 * can be raised later and old hashes still verify.
 */
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 } as const;
const KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize('NFKC'), salt, KEYLEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), derived.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Refuse absurd stored parameters: a tampered hash row must not be able to
  // turn a login into a memory-exhaustion DoS.
  if (N > 1 << 20 || r > 32 || p > 16) return false;

  const salt = Buffer.from(parts[4] as string, 'base64url');
  const expected = Buffer.from(parts[5] as string, 'base64url');
  const derived = await scrypt(password.normalize('NFKC'), salt, expected.length, {
    N,
    r,
    p,
    maxmem: 256 * 1024 * 1024,
  });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** True when a stored hash was produced with weaker parameters than the current ones. */
export function needsRehash(stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return true;
  return Number(parts[1]) < PARAMS.N;
}

export interface PasswordPolicyResult {
  ok: boolean;
  problems: string[];
}

/**
 * Length-first policy (NIST SP 800-63B): a long passphrase beats a short string
 * with a symbol in it, and composition rules mostly produce `Password1!`.
 */
const COMMON = new Set([
  'password', 'password1', 'passw0rd', '12345678', '123456789', 'qwerty123',
  'letmein123', 'welcome123', 'iloveyou', 'admin123', 'statuspage', 'changeme',
]);

export function checkPasswordPolicy(password: string, context: string[] = []): PasswordPolicyResult {
  const problems: string[] = [];
  const normalized = password.normalize('NFKC');
  if (normalized.length < 12) problems.push('must be at least 12 characters');
  if (normalized.length > 200) problems.push('must be at most 200 characters');
  if (COMMON.has(normalized.toLowerCase())) problems.push('is on the list of commonly used passwords');
  for (const ctx of context) {
    if (ctx && normalized.toLowerCase().includes(ctx.toLowerCase()) && ctx.length >= 4) {
      problems.push('must not contain your email address or name');
      break;
    }
  }
  if (/^(.)\1+$/.test(normalized)) problems.push('must not be a single repeated character');
  return { ok: problems.length === 0, problems };
}
