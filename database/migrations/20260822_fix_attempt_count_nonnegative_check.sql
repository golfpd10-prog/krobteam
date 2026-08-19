BEGIN;

-- Corrective audit on Round 1 (Agenda CMO auto-publish worker), applied
-- as a new migration on top of 20260822_add_status_lifecycle_to_studio_
-- scheduled_posts.sql rather than editing that file, since it may
-- already be reviewed/relied on as committed history (never apply-then-
-- amend). attempt_count had a NOT NULL DEFAULT 0 but nothing stopped a
-- future UPDATE from driving it negative -- this closes that gap.
ALTER TABLE studio_scheduled_posts
  ADD CONSTRAINT studio_scheduled_posts_attempt_count_nonnegative_check
  CHECK (attempt_count >= 0);

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- ALTER TABLE studio_scheduled_posts
--   DROP CONSTRAINT studio_scheduled_posts_attempt_count_nonnegative_check;
--
-- Safe at any point -- no row can currently hold a negative attempt_count
-- (no worker exists yet to have written one), and dropping a CHECK never
-- destroys data regardless.
