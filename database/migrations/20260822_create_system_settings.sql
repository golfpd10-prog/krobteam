BEGIN;

-- Agenda CMO auto-publish worker, Round 1 (schema only). Kill switch +
-- dry-run mode (Owner directive 4 + the 2026-08-22 dry-run requirement).
-- A generic key/value table rather than a single-purpose column, since
-- it's cheap to make reusable for the next operational toggle this app
-- needs later without another migration -- but scoped here to exactly
-- one row for this feature, not a general settings system being designed
-- now. No existing table like this exists anywhere in the app (confirmed
-- during the 2026-08-21 survey).
--
-- `value` is intentionally plain TEXT with no CHECK constraint: a
-- key/value table's CHECK can't be conditioned on which key a row is
-- (Postgres CHECK constraints see only that row's own columns), so
-- constraining it here would either do nothing useful or wrongly limit
-- every future key this table might ever hold to today's three
-- auto-publish-mode values. Enforcement of 'disabled' | 'dry_run' |
-- 'live' as the only valid values for THIS key is application-level,
-- landing in Round 2 when the worker first reads this row -- disclosed
-- here as a known limitation of Round 1's schema-only scope, not an
-- oversight.
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ships disabled by construction -- directive 4 ("kill switch defaults
-- to off") and the plan's own Round 1 scope ("no worker logic yet") both
-- require this; there being no worker to read it yet makes the value
-- moot in practice for this round, but the row's existence and its
-- default are exactly what future rounds build on, so it's seeded here
-- rather than left for a later migration.
INSERT INTO system_settings (key, value)
VALUES ('auto_publish_mode', 'disabled')
ON CONFLICT (key) DO NOTHING;

COMMENT ON TABLE system_settings IS
  'Small, generic key/value operational-settings table. Currently holds exactly one row (auto_publish_mode) for the Agenda CMO auto-publish worker -- see docs/architecture/agenda-cmo-auto-publish-worker-plan.md §9/§12. Not a general settings system; add narrowly, one key at a time, as real needs arise.';
COMMENT ON COLUMN system_settings.value IS
  'Free-text; validity for a given key is enforced at the application layer, not by a DB constraint (see this migration''s own header comment for why). For auto_publish_mode: one of ''disabled'' | ''dry_run'' | ''live''.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- DROP TABLE IF EXISTS system_settings;
--
-- Safe at any point in Round 1 (no worker exists to have written a
-- non-default value here yet). Once a worker reads/depends on this table
-- in a later round, dropping it would need that dependency removed
-- first -- not a Round 1 concern.
