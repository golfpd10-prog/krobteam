BEGIN;

-- Agenda CMO auto-publish worker, Round 3 (2026-08-23). §3 of the
-- architecture plan closed studio_scheduled_posts.status at 8 values
-- BEFORE decision 8 (channel-level 'needs_review') existed -- it never
-- resolved what the parent status should be when a worker run completes
-- (not crashes) with at least one channel outcome that is genuinely
-- ambiguous (timeout, dropped connection) and no channel confirmed
-- permanently failed. None of the 8 existing values say this correctly:
-- 'publishing' implies calls are still in flight (they've all resolved
-- by the time aggregation runs); 'blocked' already means three specific
-- pre-flight-rejection cases (dead token, lapsed plan, >15min overdue)
-- and has never before been reached AFTER a real provider attempt was
-- made. Flagged to the Owner before this migration was written (not
-- decided by the assistant) -- confirmed: add a 9th value, 'needs_review',
-- matching the channel-level name 1:1 rather than overloading an
-- existing one.
--
-- Same additive drop+recreate-under-the-same-name pattern used for every
-- CHECK widening this session (Postgres has no ALTER CONSTRAINT for a
-- CHECK's value list). No existing row can hold 'needs_review' (no
-- worker code has ever run against studio_scheduled_posts.status --
-- Round 1/2 migrations that created this column are still schema-only,
-- never applied to Production), so this is safe.
ALTER TABLE studio_scheduled_posts
  DROP CONSTRAINT studio_scheduled_posts_status_check;

ALTER TABLE studio_scheduled_posts
  ADD CONSTRAINT studio_scheduled_posts_status_check
  CHECK (status IN (
    'scheduled', 'claimed', 'publishing', 'published',
    'partially_failed', 'failed', 'cancelled', 'blocked',
    'needs_review'
  ));

COMMENT ON COLUMN studio_scheduled_posts.status IS
  'Worker lifecycle status -- see docs/architecture/agenda-cmo-auto-publish-worker-plan.md §3, and the Round 3 corrective note on needs_review (2026-08-23). Distinct from publishing_jobs.status (per-channel); this is the schedule-level state. needs_review: the worker''s run completed (not crashed) and at least one channel''s outcome could not be confirmed either way -- never auto-retried, requires the Owner to check the platform directly.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-23 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE studio_scheduled_posts DROP CONSTRAINT studio_scheduled_posts_status_check;
-- ALTER TABLE studio_scheduled_posts
--   ADD CONSTRAINT studio_scheduled_posts_status_check
--   CHECK (status IN (
--     'scheduled', 'claimed', 'publishing', 'published',
--     'partially_failed', 'failed', 'cancelled', 'blocked'
--   ));
-- COMMIT;
--
-- Only safe to roll back while no row holds 'needs_review' -- true
-- throughout Round 3 (never deployed), same caveat every prior
-- CHECK-widening migration this session has documented for itself.
