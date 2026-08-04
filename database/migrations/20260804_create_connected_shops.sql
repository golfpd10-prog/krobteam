BEGIN;

CREATE TABLE IF NOT EXISTS connected_shops (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  -- Same AES-256-GCM split-column shape as social_accounts.access_token_
  -- ciphertext/access_token_iv (see src/lib/token-encryption.ts) --
  -- deliberately two columns, not the single "credentials_encrypted" named
  -- in the spec, so this reuses the exact same tested
  -- encryptToken()/decryptToken() helpers rather than inventing a second
  -- encryption-at-rest scheme. NULL for platform = 'manual', which has no
  -- API credentials at all.
  credentials_ciphertext TEXT,
  credentials_iv TEXT,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT connected_shops_platform_check
    CHECK (platform IN ('shopee', 'lazada', 'manual'))
);

CREATE INDEX IF NOT EXISTS connected_shops_tenant_id_idx
  ON connected_shops(tenant_id);

COMMENT ON TABLE connected_shops IS
  'A tenant''s shopfronts across platforms (KrobMarketplace, 2026-08-04). platform=''manual'' represents orders entered by hand / from channels with no API (e.g. Facebook/LINE DM sales) -- has no credentials, exists purely so orders.shop_id always has something to point at. shopee/lazada rows have no working credentials yet (no Open API access registered as of this migration) -- credentials_ciphertext/iv stay NULL until that lands; syncShopeeOrders()/syncLazadaOrders() (src/lib/marketplace-sync.ts) throw "not implemented" until then.';

COMMIT;
