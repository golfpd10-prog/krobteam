BEGIN;

-- Agenda CMO auto-publish worker, Round 6 (2026-08-29): decision 3's
-- account-disconnect warning ("ลบ asset/ตัดการเชื่อมต่อบัญชีที่มี schedule
-- ค้างอยู่ ต้องเตือนก่อน") needs its own durable audit trail -- and
-- specifically CANNOT reuse scheduled_post_events for this, because that
-- table's own row is itself destroyed by the exact cascade this event is
-- meant to record (studio_scheduled_posts -> scheduled_post_events is
-- ON DELETE CASCADE; disconnecting the account cascades through
-- social_accounts -> studio_scheduled_posts next). Writing an event there
-- in the SAME transaction as the disconnect would be immediately
-- destroyed by its own cascade before the transaction even commits --
-- worse than not writing one at all, since it would look like an audit
-- trail exists when nothing actually persists.
--
-- social_account_id is a plain BIGINT, deliberately NOT a foreign key
-- with ON DELETE CASCADE (or any FK at all) to social_accounts(id) --
-- the entire point of this table is to outlive the account row it
-- describes. tenant_id IS a real FK (ON DELETE CASCADE is correct there:
-- if the tenant itself is ever removed, its own history should go with
-- it, same as every other tenant-scoped table in this schema).
CREATE TABLE IF NOT EXISTS social_account_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  social_account_id BIGINT NOT NULL,
  -- Single value today (only the disconnect flow writes here) -- a real
  -- CHECK constraint anyway, matching this codebase's own discipline for
  -- every other event_type column, and cheap to widen additively later if
  -- a genuine second account-lifecycle event ever needs one (not designed
  -- speculatively beyond what Round 6 actually needs).
  event_type TEXT NOT NULL
    CONSTRAINT social_account_events_event_type_check
    CHECK (event_type IN ('account_disconnected')),
  -- Never contains a token, signed URL, or full caption -- see the
  -- route's own comment for the exact field list this round writes here
  -- (actor, page name/platform, and only the id/scheduled_at/status of
  -- each affected schedule -- never that schedule's caption).
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS social_account_events_tenant_id_created_at_idx
  ON social_account_events(tenant_id, created_at DESC);

COMMENT ON TABLE social_account_events IS
  'Agenda CMO auto-publish worker, Round 6 (2026-08-29): durable audit trail for account-lifecycle actions (currently: disconnect) that survive the referenced social_accounts row being deleted -- deliberately not FK''d to social_accounts, unlike scheduled_post_events''s relationship to studio_scheduled_posts.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-29 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP INDEX IF EXISTS social_account_events_tenant_id_created_at_idx;
-- DROP TABLE IF EXISTS social_account_events;
-- COMMIT;
--
-- Safe at any point -- purely additive new table, nothing else
-- references it (no other table has an FK pointing at it).
