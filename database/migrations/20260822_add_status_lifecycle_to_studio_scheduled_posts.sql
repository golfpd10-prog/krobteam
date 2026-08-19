BEGIN;

-- Agenda CMO auto-publish worker, Round 1 (schema only -- see
-- docs/architecture/agenda-cmo-auto-publish-worker-plan.md, commit
-- c6d9108, for the full design and the Owner's 11 confirmed product
-- decisions this migration implements the storage for). This adds the
-- worker's own claim/lifecycle tracking to studio_scheduled_posts --
-- previously a pure bookmark table with no status column at all (see
-- 20260809_create_studio_scheduled_posts.sql). No worker code exists yet
-- to write these columns; this migration only prepares the schema.
--
-- All columns nullable or safely defaulted -- every existing row gets
-- status='scheduled', which is exactly its current implicit meaning (a
-- bookmark nothing has ever acted on). Backward-compatible with the app
-- version that predates this migration: that version never reads/writes
-- these columns, and its existing queries (SELECT ... WHERE tenant_id = $1
-- ORDER BY scheduled_at) are untouched since no existing column is
-- renamed, retyped, or dropped.
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'scheduled'
    CONSTRAINT studio_scheduled_posts_status_check
    CHECK (status IN (
      'scheduled', 'claimed', 'publishing', 'published',
      'partially_failed', 'failed', 'cancelled', 'blocked'
    )),
  ADD COLUMN IF NOT EXISTS post_group_id BIGINT
    REFERENCES post_groups(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  -- Worker instance identifier (e.g. hostname+pid), for multi-worker
  -- debugging -- not an FK to anything, just a diagnostic string. Stays
  -- NULL until the worker itself exists (a later round).
  ADD COLUMN IF NOT EXISTS claimed_by TEXT,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  -- Decision 11 (2026-08-22): distinguishes "never had to be asked"
  -- (created after auto-publish shipped) from "was asked and confirmed"
  -- (a legacy row the Owner explicitly re-approved after the one-time
  -- launch sweep). Set only by the future re-confirmation UI, never by
  -- this migration.
  ADD COLUMN IF NOT EXISTS legacy_reconfirmed_at TIMESTAMPTZ;

-- Supports the worker's own core claim query (SELECT ... WHERE
-- status = 'scheduled' AND scheduled_at <= NOW() ... FOR UPDATE SKIP
-- LOCKED) -- that query is NOT tenant-scoped (a cron-triggered sweep
-- processes every tenant's due rows in one pass, see the plan's §1/§9),
-- so the existing (tenant_id, scheduled_at) index doesn't help it; this
-- one does.
CREATE INDEX IF NOT EXISTS studio_scheduled_posts_status_scheduled_at_idx
  ON studio_scheduled_posts(status, scheduled_at);

COMMENT ON COLUMN studio_scheduled_posts.status IS
  'Worker lifecycle status -- see docs/architecture/agenda-cmo-auto-publish-worker-plan.md §3. Distinct from publishing_jobs.status (per-channel); this is the schedule-level state. NULL-free (NOT NULL DEFAULT scheduled), all existing rows became scheduled on migration.';
COMMENT ON COLUMN studio_scheduled_posts.post_group_id IS
  'Set once the worker creates (or reuses, via the deterministic idempotency key) the post_groups row for this schedule. NULL until claimed and prepared.';
COMMENT ON COLUMN studio_scheduled_posts.legacy_reconfirmed_at IS
  'Decision 11 (2026-08-22): timestamp the Owner completed the mandatory five-item re-confirmation screen for a pre-existing (pre-auto-publish) row. NULL for a row that was created after auto-publish shipped and therefore never needed one.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP INDEX IF EXISTS studio_scheduled_posts_status_scheduled_at_idx;
-- ALTER TABLE studio_scheduled_posts
--   DROP COLUMN IF EXISTS status,
--   DROP COLUMN IF EXISTS post_group_id,
--   DROP COLUMN IF EXISTS claimed_at,
--   DROP COLUMN IF EXISTS claimed_by,
--   DROP COLUMN IF EXISTS completed_at,
--   DROP COLUMN IF EXISTS attempt_count,
--   DROP COLUMN IF EXISTS error_message,
--   DROP COLUMN IF EXISTS legacy_reconfirmed_at;
-- COMMIT;
--
-- Safe at any point before a worker exists to have written non-default
-- values into these columns (i.e. safe through the end of Round 1) --
-- once a worker is live and post_group_id/status carry real information,
-- rolling back would silently discard that state, so this rollback is
-- only unconditionally safe pre-Round-2.
