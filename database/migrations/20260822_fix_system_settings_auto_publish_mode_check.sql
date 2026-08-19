BEGIN;

-- Corrective audit on Round 1 (Agenda CMO auto-publish worker), applied
-- as a new migration on top of 20260822_create_system_settings.sql
-- rather than editing that file (see the sibling attempt_count fix
-- migration's own comment for why).
--
-- CORRECTION: the original migration's comment claimed a CHECK
-- constraint couldn't be conditioned on which key a row holds. That was
-- wrong -- a table-level CHECK sees every column of the same row, so a
-- constraint referencing both `key` and `value` together is entirely
-- valid Postgres and does exactly what's needed here: constrain `value`
-- ONLY when `key = 'auto_publish_mode'`, leaving every other (currently
-- hypothetical, future) key in this generic settings table completely
-- unconstrained.
ALTER TABLE system_settings
  ADD CONSTRAINT system_settings_auto_publish_mode_check
  CHECK (
    key <> 'auto_publish_mode'
    OR value IN ('disabled', 'dry_run', 'live')
  );

COMMENT ON CONSTRAINT system_settings_auto_publish_mode_check
  ON system_settings IS
  'Enforces the three valid values for the auto_publish_mode key specifically -- every other key in this generic settings table is unaffected, since the OR clause makes the constraint vacuously true for any row where key <> ''auto_publish_mode''.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- ALTER TABLE system_settings DROP CONSTRAINT system_settings_auto_publish_mode_check;
--
-- Safe at any point -- the existing seeded row (auto_publish_mode =
-- 'disabled') already satisfies the constraint, so dropping it never
-- conflicts with current data.
