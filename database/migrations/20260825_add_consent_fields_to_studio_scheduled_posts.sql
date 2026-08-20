BEGIN;

-- Agenda CMO auto-publish worker, Round 4 (2026-08-25): Consent UI &
-- Legacy Reconfirmation. Round 2's corrective audit already flagged
-- (2026-08-22) that legacy_reconfirmed_at was an unsuitable long-term
-- name for the worker's consent gate -- it was reused only because it
-- was the one column that already existed, with an explicit note that
-- Round 4 should decide the real field name. This migration adds it.
--
-- Two genuinely separate facts were being conflated into one timestamp:
--   1. The Owner authorized this specific schedule to be auto-published
--      (a real, informed decision -- via the new consent dialog for a
--      brand-new schedule, or via the legacy-reconfirmation screen for a
--      pre-existing one).
--   2. This row is a pre-existing ("legacy") schedule that has been
--      reviewed through the legacy-reconfirmation screen specifically.
--
-- auto_publish_authorized_at is now THE gate the worker checks -- set for
-- BOTH a brand-new schedule (at creation, via the mandatory consent
-- checkbox) and a legacy schedule (via reconfirmation). legacy_reconfirmed_at
-- (added by 20260822_add_status_lifecycle_to_studio_scheduled_posts.sql,
-- still schema-only, never applied to Production) is kept AS-IS, unrenamed,
-- and becomes purely descriptive: "was this row specifically reviewed via
-- the legacy screen" -- set ONLY by the legacy-reconfirmation action,
-- alongside (not instead of) auto_publish_authorized_at. A brand-new
-- schedule created after this migration never needs and never gets
-- legacy_reconfirmed_at set -- it was never "legacy" to begin with.
--
-- auto_publish_authorized_by and auto_publish_consent_version exist
-- specifically because "who confirmed, and which version of the consent
-- copy they saw" must be auditable (Round 4's own requirement) --
-- neither is inferable from auto_publish_authorized_at alone.
-- auto_publish_authorized_by is a real human user id ONLY -- Round 3's
-- per-tenant system worker user (agenda-cmo-worker+{id}@system.internal)
-- must never appear here; nothing in this migration or Round 4's code
-- ever passes that user's id to this column.
--
-- Deliberately does NOT set auto_publish_authorized_at (or
-- legacy_reconfirmed_at) for any existing row -- every row, new or old,
-- starts unauthorized. No implicit consent, ever, for any row that
-- exists before or after this migration. Additive and nullable; no
-- existing row is affected beyond gaining two new NULL columns.
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS auto_publish_authorized_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_publish_authorized_by BIGINT REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS auto_publish_consent_version TEXT;

-- Supports the worker's eligibility query (WHERE ... AND
-- auto_publish_authorized_at IS NOT NULL) and the legacy-review screen's
-- own listing query (WHERE auto_publish_authorized_at IS NULL).
CREATE INDEX IF NOT EXISTS studio_scheduled_posts_auto_publish_authorized_at_idx
  ON studio_scheduled_posts(auto_publish_authorized_at);

COMMENT ON COLUMN studio_scheduled_posts.auto_publish_authorized_at IS
  'Agenda CMO auto-publish worker, Round 4 (2026-08-25): the real consent gate -- set only when a human (Owner/Admin) explicitly authorized THIS row to be auto-published, via either the new-schedule consent dialog or the legacy-reconfirmation screen. Never set implicitly. Supersedes legacy_reconfirmed_at as the worker''s eligibility check (see agenda-cmo-worker.ts).';
COMMENT ON COLUMN studio_scheduled_posts.auto_publish_authorized_by IS
  'Agenda CMO auto-publish worker, Round 4 (2026-08-25): which user granted consent (server-derived from the session at confirm time, never client-supplied). Always a real human -- never the per-tenant system worker user Round 3 created for created_by attribution.';
COMMENT ON COLUMN studio_scheduled_posts.auto_publish_consent_version IS
  'Agenda CMO auto-publish worker, Round 4 (2026-08-25): which version of the consent dialog/copy the user saw when they authorized this row (server-stamped from a canonical constant, never client-supplied) -- lets a future copy change be distinguished from what an existing consented row actually agreed to.';
COMMENT ON COLUMN studio_scheduled_posts.legacy_reconfirmed_at IS
  'Round 1 (2026-08-22), redefined by Round 4 (2026-08-25): purely descriptive now -- "was this specific pre-existing row reviewed via the legacy-reconfirmation screen". Set only alongside auto_publish_authorized_at by that one screen, never on its own and never by the new-schedule consent dialog. NOT the worker''s eligibility gate any more -- see auto_publish_authorized_at.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-25 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP INDEX IF EXISTS studio_scheduled_posts_auto_publish_authorized_at_idx;
-- ALTER TABLE studio_scheduled_posts
--   DROP COLUMN IF EXISTS auto_publish_authorized_at,
--   DROP COLUMN IF EXISTS auto_publish_authorized_by,
--   DROP COLUMN IF EXISTS auto_publish_consent_version;
-- COMMIT;
--
-- Safe at any point before Round 4's code is live and has written real
-- consent data into these columns -- nothing else references them (no
-- FK points at them; auto_publish_authorized_by itself IS a new FK
-- outward to users(id), dropped along with its owning column).
