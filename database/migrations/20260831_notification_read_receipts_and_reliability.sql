BEGIN;

-- Agenda CMO auto-publish worker, Round 7 corrective audit (2026-08-31).
--
-- Root cause of finding #1: notifications.read_at was a single
-- tenant-wide column -- one Owner marking a notification read made it
-- read for every user session at that tenant (users.tenant_id has no
-- uniqueness constraint forcing exactly one user per tenant; multiple
-- 'owner'-role users CAN share a tenant_id). Fixed by moving read state
-- into its own per-(notification, user) table -- notifications itself
-- stays a tenant-level broadcast (unchanged), but "have I personally
-- read this" is now tracked per session user.
DROP INDEX IF EXISTS notifications_tenant_unread_idx;
ALTER TABLE notifications DROP COLUMN IF EXISTS read_at;

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id BIGINT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- The composite PK is both the natural key AND the idempotency
  -- guarantee: "mark read" is always INSERT ... ON CONFLICT DO NOTHING
  -- on this exact pair, so a double-click or two concurrent requests for
  -- the same (notification, user) produce exactly one row, never an
  -- error, never a duplicate.
  PRIMARY KEY (notification_id, user_id)
);

-- "Is this notification read for user X" and "list unread notification
-- ids for user X" both filter/join on user_id; notification_id alone is
-- already covered by the PK's leading column being notification_id would
-- help notification_id-first lookups, but the PK as declared leads with
-- notification_id -- add the user_id-first index for the other direction
-- (used by countUnreadNotifications' NOT EXISTS check per notification,
-- and by listNotifications' per-tenant LEFT JOIN, both of which need to
-- find a specific user's rows quickly).
CREATE INDEX IF NOT EXISTS notification_reads_user_id_idx
  ON notification_reads(user_id);

COMMENT ON TABLE notification_reads IS
  'Agenda CMO auto-publish worker, Round 7 corrective audit (2026-08-31): per-user read state for the tenant-broadcast notifications table. ON DELETE CASCADE from both parents is correct here (unlike notifications.scheduled_post_id/social_account_id) -- a read receipt has no meaning once either its notification or its user is gone; nothing needs it to survive.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-31 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP TABLE IF EXISTS notification_reads;
-- ALTER TABLE notifications ADD COLUMN read_at TIMESTAMPTZ;
-- CREATE INDEX IF NOT EXISTS notifications_tenant_unread_idx ON notifications(tenant_id, read_at);
-- COMMIT;
--
-- Safe at any point -- neither notifications nor notification_reads has
-- shipped to Production yet (this whole feature is still unpushed), so
-- there is no real read_at data to lose by dropping the column.
