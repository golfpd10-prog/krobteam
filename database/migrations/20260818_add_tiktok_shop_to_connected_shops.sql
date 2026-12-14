BEGIN;

-- TikTok Shop Partner Center app approved (Standard Access, self-use),
-- adding the real OAuth connect/callback flow (src/app/api/app/commerce/
-- tiktok-shop/*) alongside Lazada's -- same connected_shops table, same
-- encrypted-credentials-blob convention (see upsertConnectedShopCredentials,
-- commerce.ts), just a new platform value.
ALTER TABLE connected_shops DROP CONSTRAINT connected_shops_platform_check;
ALTER TABLE connected_shops ADD CONSTRAINT connected_shops_platform_check
  CHECK (platform IN ('shopee', 'lazada', 'tiktok_shop', 'manual'));

COMMIT;
