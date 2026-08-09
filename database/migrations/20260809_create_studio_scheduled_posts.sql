BEGIN;

-- Round 6 P1-2 correction: Studio's โพสต์ tab gets a "ตั้งเวลา" action so
-- posts scheduled here can show up on the new Agenda CMO page. Owner's
-- exact scope decision: this is a pending-record bookmark only, not a
-- real scheduler -- nothing ever auto-publishes from this table (no
-- cron/worker reads it), the Owner comes back and hits the normal
-- "โพสต์" button manually when ready. No status column for that reason:
-- a row here always means "still pending" until the Owner deletes it
-- (Agenda CMO's own delete action), there is no other state to track.
CREATE TABLE IF NOT EXISTS studio_scheduled_posts (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  social_account_id BIGINT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  studio_asset_id BIGINT NOT NULL REFERENCES studio_assets(id) ON DELETE CASCADE,
  studio_product_id BIGINT REFERENCES studio_products(id) ON DELETE SET NULL,
  caption TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS studio_scheduled_posts_tenant_id_idx
  ON studio_scheduled_posts (tenant_id, scheduled_at);

COMMENT ON TABLE studio_scheduled_posts IS
  'Pending-only "ตั้งเวลา" bookmarks from Studio''s โพสต์ tab, listed on the Agenda CMO page. No auto-publish -- the Owner posts manually later, then deletes the row.';

COMMIT;
