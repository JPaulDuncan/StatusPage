-- Shared rate-limit counters.
--
-- The in-process limiter is correct for a single container but useless the
-- moment the app is replicated (Vercel runs many isolated instances). This
-- table is the durable fallback: a fixed-window counter keyed by
-- "bucket:identity", cheap enough to run on the auth path.
CREATE TABLE rate_limit_counters (
  key               TEXT PRIMARY KEY,
  count             INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ NOT NULL
);
CREATE INDEX rate_limit_expiry_idx ON rate_limit_counters (expires_at);
