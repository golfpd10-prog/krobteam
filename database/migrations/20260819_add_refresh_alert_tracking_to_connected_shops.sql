BEGIN;

-- Backs the "don't spam" rule for refresh-tiktok-shop-token/route.ts's new
-- email alert (2026-08-19): alert once when a shop's refresh first starts
-- failing, then stay quiet on every retry within the same streak, EXCEPT
-- re-alert once per ~24h if it's still broken -- so an ongoing outage
-- doesn't go silent for its whole (short, ~7-day-token) duration, but a
-- transient blip doesn't spam an email every 6h either. Both reset to
-- NULL the moment a refresh succeeds (see recordShopRefreshOutcome,
-- commerce.ts). Nullable/generic on connected_shops (not a tiktok_shop-
-- specific table) so a future Lazada refresh cron can reuse the same
-- mechanism.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS refresh_failed_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refresh_alert_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN connected_shops.refresh_failed_since IS
  'When this shop''s credentials refresh started failing (first failure of the current streak). NULL whenever the most recent refresh attempt succeeded.';
COMMENT ON COLUMN connected_shops.refresh_alert_sent_at IS
  'When an alert email was last sent for the current refresh_failed_since streak -- re-alert only once ~24h has passed since this, not on every cron tick.';

COMMIT;
