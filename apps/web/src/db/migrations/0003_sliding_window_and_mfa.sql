-- Sliding-window rate limiting, multi-factor authentication, and audit
-- integrity.

-- The limiter now keeps the previous window's count alongside the current one,
-- so a request near a boundary is judged against a weighted blend of the two
-- rather than against a counter that resets to zero. See
-- src/lib/security/sliding-window.ts.
ALTER TABLE rate_limit_counters ADD COLUMN prev_count INTEGER NOT NULL DEFAULT 0;

-- --------------------------------------------------------------- TOTP / MFA

ALTER TABLE users
  -- AES-256-GCM; the shared secret has to be recoverable to verify a code.
  ADD COLUMN totp_secret_enc TEXT,
  ADD COLUMN totp_enrolled_at TIMESTAMPTZ,
  -- The last time step accepted for this account. TOTP codes stay valid for a
  -- whole step (and we allow one step of clock skew either side), so without
  -- this a code observed over someone's shoulder -- or lifted from a phishing
  -- proxy -- can be replayed for up to 90 seconds.
  ADD COLUMN totp_last_step BIGINT;

-- Single-use codes for when the authenticator is lost. Stored hashed: they are
-- password-equivalent, and an operator who has lost their phone is already
-- having a bad enough day without a breach on top.
CREATE TABLE mfa_recovery_codes (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash         TEXT NOT NULL UNIQUE,
  used_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX mfa_recovery_codes_user_idx ON mfa_recovery_codes (user_id) WHERE used_at IS NULL;

-- The state between "password accepted" and "second factor accepted".
--
-- Deliberately not a session: until the second factor is verified there is no
-- session at all, so a stolen challenge cannot be used as a half-authenticated
-- credential. It carries no authority beyond "this password was correct
-- moments ago", expires in minutes, and is destroyed on use.
CREATE TABLE mfa_challenges (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash        TEXT NOT NULL UNIQUE,
  attempts          INTEGER NOT NULL DEFAULT 0,
  ip_hash           TEXT,
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX mfa_challenges_expiry_idx ON mfa_challenges (expires_at);

-- ------------------------------------------------------------ audit integrity

-- Each row commits to the one before it:
--
--   entry_hash = HMAC(key, prev_hash || canonical(row))
--
-- The key lives in the environment, not the database, so an attacker who
-- reaches Postgres alone cannot recompute the chain after editing or deleting a
-- row. It does not prevent tampering; it makes tampering detectable, which is
-- the most a log stored next to the application can honestly offer.
ALTER TABLE audit_log
  ADD COLUMN prev_hash TEXT,
  ADD COLUMN entry_hash TEXT;

-- Append-only at the database level. A trigger is not a security boundary
-- against a superuser -- they can drop it -- but it stops every accident and
-- every ordinary account, and raising the bar to "had to disable the trigger
-- first" is worth one function.
CREATE OR REPLACE FUNCTION audit_log_is_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (attempted %)', TG_OP
    USING HINT = 'Audit rows are never modified or removed. Retention is handled by partition drop, not DELETE.';
END;
$$;

CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
