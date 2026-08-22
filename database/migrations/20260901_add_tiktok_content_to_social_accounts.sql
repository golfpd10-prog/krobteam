BEGIN;

-- TikTok Content Posting API ("Connect TikTok" in Studio, 2026-09-01) --
-- a personal-account Login Kit OAuth connection, fully independent of the
-- TikTok Shop integration (different TikTok for Developers app, different
-- client key/secret, different scopes: user.info.basic + video.upload).
-- Reuses social_accounts as-is for page_id/page_name/access_token_*/
-- expires_at/status/last_validated_at -- page_id holds TikTok's open_id
-- (stable per app+user), page_name holds display_name. See
-- src/lib/tiktok-content.ts for the OAuth + Content Posting API client.
ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_platform_check;

ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_platform_check
    CHECK (platform IN ('facebook', 'instagram', 'tiktok'));

-- Facebook Page tokens have no refresh token (long-lived, re-fetched only
-- via reconnect); Instagram's is refreshed in place via a single
-- long-lived token exchange with no separate refresh credential either.
-- TikTok Login Kit is the first platform here that issues a genuinely
-- separate, rotating refresh_token (access_token expires in 24h; the
-- refresh_token itself expires in 365 days and TikTok issues a NEW one
-- on every use, per their docs) -- nullable/additive, only ever populated
-- for platform = 'tiktok'.
ALTER TABLE social_accounts
  ADD COLUMN IF NOT EXISTS refresh_token_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS refresh_token_iv TEXT;

COMMENT ON COLUMN social_accounts.refresh_token_ciphertext IS
  'TikTok Content Posting only (2026-09-01): AES-256-GCM-encrypted OAuth refresh_token (see src/lib/token-encryption.ts), same encryption as access_token_ciphertext. NULL for facebook/instagram rows. TikTok rotates this value on every refresh -- refresh-tiktok-content-token/route.ts overwrites it in place, never appends.';
COMMENT ON COLUMN social_accounts.refresh_token_iv IS
  'IV paired with refresh_token_ciphertext -- see that column''s comment.';

-- Same "alert once per failure streak, re-alert daily while still
-- broken, reset on success" tracking already proven for connected_shops
-- (20260819_add_refresh_alert_tracking_to_connected_shops.sql) --
-- reused here verbatim for TikTok Content's 24h access-token refresh
-- cron (refresh-tiktok-content-token/route.ts) rather than inventing a
-- second mechanism. Nullable/generic on social_accounts (not
-- tiktok-specific) for the same reason that column's comment gives:
-- future reuse by any other platform's refresh cron.
ALTER TABLE social_accounts
  ADD COLUMN IF NOT EXISTS refresh_failed_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refresh_alert_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN social_accounts.refresh_failed_since IS
  'When this account''s token refresh started failing (first failure of the current streak). NULL whenever the most recent refresh attempt succeeded. Currently only written by TikTok Content''s refresh cron.';
COMMENT ON COLUMN social_accounts.refresh_alert_sent_at IS
  'When an alert (system-alerts.ts) was last sent for the current refresh_failed_since streak -- re-alert only once ~24h has passed since this, not on every cron tick.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-09-01 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE social_accounts
--   DROP COLUMN IF EXISTS refresh_token_ciphertext,
--   DROP COLUMN IF EXISTS refresh_token_iv,
--   DROP COLUMN IF EXISTS refresh_failed_since,
--   DROP COLUMN IF EXISTS refresh_alert_sent_at;
-- ALTER TABLE social_accounts DROP CONSTRAINT social_accounts_platform_check;
-- ALTER TABLE social_accounts
--   ADD CONSTRAINT social_accounts_platform_check
--   CHECK (platform IN ('facebook', 'instagram'));
-- COMMIT;
--
-- Only safe to roll back while no row actually holds platform = 'tiktok'
-- -- true until the connect flow below is deployed and used.
