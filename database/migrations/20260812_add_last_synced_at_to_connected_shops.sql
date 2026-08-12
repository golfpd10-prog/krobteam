BEGIN;

-- syncLazadaOrders() watermark (src/lib/commerce-sync.ts). NULL means
-- "never synced" -- first sync backfills the last 30 days via
-- created_after. Non-NULL means "use update_after from here" so a re-sync
-- catches status changes on orders created before this timestamp too, not
-- just brand-new orders. Captured at the START of a sync run and only
-- advanced once that whole run completes with zero per-order errors, so a
-- mid-run crash or partial failure re-scans the same window next time
-- instead of silently skipping orders that changed during the run.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;

COMMENT ON COLUMN connected_shops.last_synced_at IS
  'Watermark for syncLazadaOrders() incremental sync. NULL = never synced (first sync backfills the last 30 days via created_after); non-NULL = the last fully-successful sync run''s start time, used as update_after on the next run.';

COMMIT;
