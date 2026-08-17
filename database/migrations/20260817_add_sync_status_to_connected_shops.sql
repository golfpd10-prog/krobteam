BEGIN;

-- UX audit Phase 1A (2026-08-17): the Owner-facing "การเชื่อมต่อ" tab had
-- no way to show a Lazada connection is broken -- syncAllLazadaShops()
-- (src/lib/commerce-sync.ts) already catches and logs sync failures, but
-- only to the cron log file, never persisted anywhere queryable by the UI.
-- Mirrors social_accounts.status's role for Facebook, but as two columns
-- (status + message) rather than one enum, since a Lazada sync failure
-- needs a human-readable reason (expired token vs. Lazada API error vs.
-- partial per-order failures) that a bare enum can't carry.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS last_sync_status TEXT,
  ADD COLUMN IF NOT EXISTS last_sync_error TEXT;

ALTER TABLE connected_shops
  ADD CONSTRAINT connected_shops_last_sync_status_check
  CHECK (last_sync_status IS NULL OR last_sync_status IN ('ok', 'error'));

COMMENT ON COLUMN connected_shops.last_sync_status IS
  'Outcome of the most recent sync attempt (syncLazadaOrders, commerce-sync.ts) -- NULL = never synced, "ok" = completed cleanly (watermark advanced), "error" = either a hard failure (bad/expired credentials, Lazada API error) or a run that completed with per-order errors (watermark did not advance). Always NULL for platform != lazada.';
COMMENT ON COLUMN connected_shops.last_sync_error IS
  'Human-readable reason for the most recent last_sync_status = ''error'' -- NULL whenever last_sync_status is NULL or ''ok''.';

COMMIT;
