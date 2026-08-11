BEGIN;

-- Needed for the Lazada OAuth callback (src/app/api/app/commerce/lazada/
-- callback/route.ts) to upsert rather than duplicate: connected_shops had
-- no external identifier to match an existing row against on reconnect
-- (only shop_name, which Lazada could return differently between
-- authorizations). Nullable/no default -- 'manual' shops and any
-- shopee/lazada row created by hand (commerce/shops POST route) never
-- get one.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS external_account_id TEXT;

-- Partial (not plain UNIQUE) so multiple rows with external_account_id
-- IS NULL -- every manual/hand-entered shop today -- don't collide with
-- each other.
CREATE UNIQUE INDEX IF NOT EXISTS connected_shops_tenant_platform_external_account_idx
  ON connected_shops(tenant_id, platform, external_account_id)
  WHERE external_account_id IS NOT NULL;

COMMENT ON COLUMN connected_shops.external_account_id IS
  'Platform-side seller/account id (e.g. Lazada''s account_id from /auth/token/create) -- lets a re-authorization upsert the same connected_shops row instead of creating a duplicate. NULL for manual shops and any shop connected before this column existed.';

COMMIT;
