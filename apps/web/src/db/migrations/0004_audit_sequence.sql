-- Tail-truncation detection for the audit log.
--
-- The hash chain catches a row that was modified, and catches a row removed
-- from the middle (the row after it no longer matches its recorded prev_hash).
-- It cannot catch rows removed from the *end*: what remains is a shorter but
-- perfectly consistent chain.
--
-- A sequence closes that. Postgres sequences do not roll back, so after any
-- deletion the sequence's last_value stays ahead of the highest surviving
-- number. Comparing the two turns "the last N entries were deleted" into a
-- detectable state. An attacker would additionally have to setval() the
-- sequence back, which is one more deliberate step and one more thing to get
-- exactly right.

ALTER TABLE audit_log ADD COLUMN seq BIGINT;
CREATE SEQUENCE audit_log_seq OWNED BY audit_log.seq;

-- The append-only trigger blocks the backfill, so it is lifted for the duration
-- of this transaction and restored before the transaction ends. Both statements
-- are inside the migration's transaction: if anything here fails, the trigger
-- comes back with everything else.
ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update;

WITH ordered AS (
  SELECT id, row_number() OVER (ORDER BY created_at ASC, id ASC) AS rn FROM audit_log
)
UPDATE audit_log a SET seq = o.rn FROM ordered o WHERE a.id = o.id;

ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update;

SELECT setval('audit_log_seq', GREATEST(1, (SELECT COALESCE(MAX(seq), 0) FROM audit_log)), true);

ALTER TABLE audit_log ALTER COLUMN seq SET DEFAULT nextval('audit_log_seq');
ALTER TABLE audit_log ALTER COLUMN seq SET NOT NULL;
CREATE UNIQUE INDEX audit_log_seq_idx ON audit_log (seq);
