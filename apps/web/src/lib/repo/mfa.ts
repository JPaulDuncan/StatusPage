import { query, queryOne, transaction } from '@/db/client';
import { newId } from '@/lib/ids';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { keyedHash, randomToken } from '@/lib/security/keys';
import {
  currentStep,
  generateRecoveryCode,
  generateTotpSecret,
  normaliseRecoveryCode,
  verifyCode,
} from '@/lib/auth/totp';

/**
 * Second-factor state.
 *
 * The shared secret is the one credential here that has to be recoverable --
 * verifying a code means recomputing it -- so it is encrypted rather than
 * hashed, with a key derived from SECRET_KEY and held in the environment.
 * Recovery codes are password-equivalent and get hashed like passwords.
 */

const CHALLENGE_TTL_MINUTES = 5;
const MAX_CHALLENGE_ATTEMPTS = 5;
const RECOVERY_CODE_COUNT = 10;

export interface MfaState {
  enrolled: boolean;
  /** Present once a secret has been generated, whether or not it is active. */
  secret: string | null;
  lastStep: number | null;
  recoveryCodesRemaining: number;
}

export async function getMfaState(userId: string): Promise<MfaState> {
  const row = await queryOne<{
    totp_secret_enc: string | null;
    totp_enrolled_at: Date | null;
    totp_last_step: string | null;
    remaining: string;
  }>(
    `SELECT u.totp_secret_enc, u.totp_enrolled_at, u.totp_last_step,
            (SELECT COUNT(*)::text FROM mfa_recovery_codes r
              WHERE r.user_id = u.id AND r.used_at IS NULL) AS remaining
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  if (!row) return { enrolled: false, secret: null, lastStep: null, recoveryCodesRemaining: 0 };

  return {
    enrolled: row.totp_enrolled_at !== null,
    secret: row.totp_secret_enc ? decryptSecret(row.totp_secret_enc) : null,
    lastStep: row.totp_last_step === null ? null : Number(row.totp_last_step),
    recoveryCodesRemaining: Number(row.remaining ?? 0),
  };
}

/**
 * Generates a secret and stores it *without* activating it.
 *
 * Enrolment is two steps on purpose: the secret is only switched on once the
 * operator has proved they can produce a code from it. Activating on generation
 * is how people lock themselves out by scanning a QR code that did not save.
 */
export async function beginEnrollment(userId: string): Promise<string> {
  const secret = generateTotpSecret();
  await query(`UPDATE users SET totp_secret_enc = $2, totp_enrolled_at = NULL, updated_at = now() WHERE id = $1`, [
    userId,
    encryptSecret(secret),
  ]);
  return secret;
}

export interface ActivationResult {
  activated: boolean;
  recoveryCodes?: string[];
}

export async function activateEnrollment(userId: string, code: string): Promise<ActivationResult> {
  const state = await getMfaState(userId);
  if (!state.secret) return { activated: false };

  const result = verifyCode(state.secret, code, { lastUsedStep: state.lastStep });
  if (!result.valid) return { activated: false };

  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());

  await transaction(async (tx) => {
    await tx.query(
      `UPDATE users SET totp_enrolled_at = now(), totp_last_step = $2, updated_at = now() WHERE id = $1`,
      [userId, String(result.step ?? currentStep())],
    );
    // Re-enrolling replaces the old codes rather than adding to them, so the
    // set someone printed last year stops working.
    await tx.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
    for (const plain of codes) {
      await tx.query(`INSERT INTO mfa_recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`, [
        newId('usr'),
        userId,
        keyedHash('recovery-code', normaliseRecoveryCode(plain)),
      ]);
    }
  });

  return { activated: true, recoveryCodes: codes };
}

export async function disableMfa(userId: string): Promise<void> {
  await transaction(async (tx) => {
    await tx.query(
      `UPDATE users SET totp_secret_enc = NULL, totp_enrolled_at = NULL, totp_last_step = NULL, updated_at = now()
        WHERE id = $1`,
      [userId],
    );
    await tx.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
  });
}

/** Records the step a code belonged to so the same code cannot be presented twice. */
export async function recordTotpStep(userId: string, step: number): Promise<void> {
  await query(`UPDATE users SET totp_last_step = $2 WHERE id = $1`, [userId, String(step)]);
}

/**
 * Spends a recovery code.
 *
 * The update is conditional on `used_at IS NULL` and returns the row, so two
 * simultaneous attempts with the same code cannot both succeed -- the second
 * one updates nothing.
 */
export async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE mfa_recovery_codes SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
      RETURNING id`,
    [userId, keyedHash('recovery-code', normaliseRecoveryCode(code))],
  );
  return rows.length > 0;
}

// ------------------------------------------------------------- challenges

export interface Challenge {
  id: string;
  userId: string;
  attempts: number;
}

/**
 * The state between "password accepted" and "second factor accepted".
 *
 * Deliberately not a session: until the second factor is verified there is no
 * session at all, so a stolen challenge is not a half-authenticated credential.
 * It expires in minutes and is destroyed on use.
 */
export async function createChallenge(userId: string, ipHash: string | null): Promise<string> {
  const token = randomToken(32);
  // One live challenge per account. Otherwise a password-spraying attacker who
  // guesses one password can accumulate challenges and grind the second factor
  // across all of them in parallel.
  await query(`DELETE FROM mfa_challenges WHERE user_id = $1`, [userId]);
  await query(
    `INSERT INTO mfa_challenges (id, user_id, token_hash, ip_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval)`,
    [newId('ses'), userId, keyedHash('mfa-challenge', token), ipHash, String(CHALLENGE_TTL_MINUTES)],
  );
  return token;
}

export async function findChallenge(token: string): Promise<Challenge | null> {
  const row = await queryOne<{ id: string; user_id: string; attempts: number }>(
    `SELECT id, user_id, attempts FROM mfa_challenges
      WHERE token_hash = $1 AND expires_at > now()`,
    [keyedHash('mfa-challenge', token)],
  );
  if (!row) return null;
  if (row.attempts >= MAX_CHALLENGE_ATTEMPTS) {
    await query(`DELETE FROM mfa_challenges WHERE id = $1`, [row.id]);
    return null;
  }
  return { id: row.id, userId: row.user_id, attempts: row.attempts };
}

export async function recordChallengeAttempt(id: string): Promise<void> {
  await query(`UPDATE mfa_challenges SET attempts = attempts + 1 WHERE id = $1`, [id]);
}

export async function consumeChallenge(id: string): Promise<void> {
  await query(`DELETE FROM mfa_challenges WHERE id = $1`, [id]);
}

export async function pruneExpiredChallenges(): Promise<number> {
  const rows = await query(`DELETE FROM mfa_challenges WHERE expires_at < now() RETURNING id`);
  return rows.length;
}
