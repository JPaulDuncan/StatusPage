import { query, queryOne } from '@/db/client';
import { newId } from '@/lib/ids';
import { hashPassword } from '@/lib/auth/password';
import type { Role } from '@/lib/auth/scopes';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  disabled: boolean;
  failed_logins: number;
  locked_until: Date | null;
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  return queryOne<UserRecord>(
    `SELECT id, email, name, password_hash, role, disabled, failed_logins, locked_until
       FROM users WHERE email = $1`,
    [email],
  );
}

export async function findUserById(id: string): Promise<UserRecord | null> {
  return queryOne<UserRecord>(
    `SELECT id, email, name, password_hash, role, disabled, failed_logins, locked_until
       FROM users WHERE id = $1`,
    [id],
  );
}

export async function createUser(input: { email: string; name: string; password: string; role: Role }): Promise<string> {
  const id = newId('usr');
  await query(`INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)`, [
    id,
    input.email,
    input.name,
    await hashPassword(input.password),
    input.role,
  ]);
  return id;
}

/**
 * Per-account lockout with a bounded, exponential backoff.
 *
 * The window is intentionally short (minutes, not hours) and capped: a lockout
 * that an anonymous attacker can trigger at will is itself a denial-of-service
 * against the operator who needs to post an incident update *right now*. The
 * real brute-force defence is the IP rate limit plus scrypt's cost; this exists
 * to make an online guessing run against one known account uneconomic.
 */
export async function recordFailedLogin(userId: string): Promise<void> {
  await query(
    `UPDATE users
        SET failed_logins = failed_logins + 1,
            locked_until = CASE
              WHEN failed_logins + 1 >= 5
              THEN now() + (LEAST(POWER(2, LEAST(failed_logins + 1 - 4, 6)), 32) || ' minutes')::interval
              ELSE locked_until END,
            updated_at = now()
      WHERE id = $1`,
    [userId],
  );
}

export async function recordSuccessfulLogin(userId: string): Promise<void> {
  await query(`UPDATE users SET failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1`, [userId]);
}

export async function updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
  await query(`UPDATE users SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1`, [
    userId,
    passwordHash,
  ]);
}

export async function countUsers(): Promise<number> {
  const row = await queryOne<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
  return Number(row?.count ?? 0);
}
