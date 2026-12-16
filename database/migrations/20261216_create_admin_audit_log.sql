BEGIN;

-- Who did what in the admin realm (2026-12-16). Written by:
--   website.save / website.restore / website.upload  (/api/dashboard/website/*)
--   lead.status / lead.notes / lead.delete            (/api/dashboard/leads/[id])
--   leads.purge                                       (/api/system/leads/purge-expired, user_id NULL)
-- Shown in /dashboard/website "ประวัติการแก้ไข", and used to say who saved
-- each content.js backup.
--
-- detail must NEVER hold customer PII (name, phone, brief, notes text):
-- leads are referenced by id only. src/lib/admin-audit.ts enforces an
-- allowlist of detail keys per action.
--
-- user_id is NULL for system jobs; ON DELETE SET NULL keeps the history
-- if an admin account is ever removed.
--
-- Rollback: DROP TABLE IF EXISTS admin_audit_log;
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL CHECK (action ~ '^[a-z]+\.[a-z_]+$' AND char_length(action) <= 64),
  target      TEXT CHECK (char_length(target) <= 200),
  detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS admin_audit_log_created_at_idx
  ON admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_action_created_at_idx
  ON admin_audit_log (action, created_at DESC);

COMMENT ON TABLE admin_audit_log IS
  'Admin actions (website edits, lead changes, system purges). detail never contains customer PII.';

COMMIT;
