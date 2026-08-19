BEGIN;

-- Agenda CMO auto-publish worker, Round 1 (schema only). Decision 8
-- (2026-08-22): an ambiguous provider outcome (timeout, dropped
-- connection, any response that doesn't clearly confirm the post was or
-- wasn't created) must land in a distinct, visible channel-level status
-- that is NEVER auto-retried -- not silently left 'pending' and not
-- marked 'failed' (which would make it auto-retry-eligible and risk a
-- real duplicate post on the platform). This reverses the original
-- 2026-08-21 draft's "no widening needed" conclusion for
-- publishing_jobs.status.
--
-- Same additive-in-effect pattern already used for the 'retrying' value
-- earlier this session (20260820_add_retrying_status_to_publishing_jobs.sql)
-- -- Postgres has no ALTER CONSTRAINT for a CHECK's value list, so this
-- drops and recreates the constraint under the same name. Verified via a
-- read-only query against the real table (2026-08-22, not a write) that
-- every one of its 12 existing rows is 'posted' -- none can currently
-- hold a value this widened constraint wouldn't already have accepted,
-- so this is safe.
ALTER TABLE publishing_jobs
  DROP CONSTRAINT publishing_jobs_status_check;

ALTER TABLE publishing_jobs
  ADD CONSTRAINT publishing_jobs_status_check
  CHECK (status = ANY (ARRAY[
    'pending'::text, 'retrying'::text, 'posted'::text, 'failed'::text,
    'needs_review'::text
  ]));

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE publishing_jobs DROP CONSTRAINT publishing_jobs_status_check;
-- ALTER TABLE publishing_jobs
--   ADD CONSTRAINT publishing_jobs_status_check
--   CHECK (status = ANY (ARRAY['pending'::text, 'retrying'::text, 'posted'::text, 'failed'::text]));
-- COMMIT;
--
-- Only safe to roll back while no row actually holds 'needs_review' --
-- true throughout Round 1 (no worker exists yet to ever write that
-- value), so unconditionally safe for as long as Round 1 stands alone.
-- Once a later round's worker starts writing 'needs_review' rows, this
-- rollback would first need every such row moved to another status (or
-- deleted), same caveat the 'retrying' migration already documented for
-- itself.
