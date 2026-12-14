BEGIN;

-- TikTok Shop's access_token is ~7 days (vs. social_accounts.expires_at's
-- role for Facebook/Instagram's much longer-lived tokens) -- needs its own
-- refresh cron with a tight staleness window (see refresh-tiktok-shop-token/
-- route.ts), which needs a queryable expiry rather than decrypting every
-- connected_shops row on every cron tick. Nullable and platform-agnostic on
-- purpose (mirrors social_accounts.expires_at) -- Lazada rows stay NULL
-- until/if a Lazada refresh cron is ever built the same way.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS credentials_expires_at TIMESTAMPTZ;

COMMENT ON COLUMN connected_shops.credentials_expires_at IS
  'When credentials_ciphertext''s access token expires, if the platform reports one (TikTok Shop: ~7 days; set by upsertConnectedShopCredentials/updateShopCredentials in commerce.ts). NULL for platforms that don''t track this yet (manual, shopee, and lazada rows until a Lazada refresh cron exists).';

COMMIT;
