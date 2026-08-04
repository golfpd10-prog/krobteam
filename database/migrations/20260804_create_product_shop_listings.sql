BEGIN;

-- NOT part of the original spec's table list -- added because the 4-status
-- requirement ("วางขายอยู่/ต้องแก้ไข/ปิดใช้งาน/แบบร่าง") is inherently
-- per (product, shop) pair, not per product: the same product can be
-- "วางขายอยู่" on one connected shop and "ต้องแก้ไข" on another
-- simultaneously. A single status column added to products can't represent
-- that, and products.status already means something else entirely (see
-- this migration's sibling report -- it's a stock-health indicator:
-- พร้อมขาย/ปิดการขาย/ใกล้หมด/หมด, rendered by ProductStatusBadge.tsx on
-- the existing /app/products page). This is a join table, not a new
-- top-level entity -- kept as close to a plain ALTER TABLE as the actual
-- data shape allows.
CREATE TABLE IF NOT EXISTS product_shop_listings (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES connected_shops(id) ON DELETE CASCADE,
  -- Platform's own listing/item ID once actually synced. NULL until a real
  -- Shopee/Lazada push happens (see marketplace-sync.ts stubs) or for a
  -- 'manual' shop, which never has one.
  external_listing_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_shop_listings_status_check
    CHECK (status IN ('active', 'needs_edit', 'disabled', 'draft')),
  CONSTRAINT product_shop_listings_product_shop_unique
    UNIQUE (product_id, shop_id)
);

CREATE INDEX IF NOT EXISTS product_shop_listings_tenant_id_idx
  ON product_shop_listings(tenant_id);
CREATE INDEX IF NOT EXISTS product_shop_listings_product_id_idx
  ON product_shop_listings(product_id);
CREATE INDEX IF NOT EXISTS product_shop_listings_shop_id_idx
  ON product_shop_listings(shop_id);

COMMENT ON TABLE product_shop_listings IS
  'Per (product, connected shop) listing state (KrobMarketplace, 2026-08-04) -- active/needs_edit/disabled/draft, independent of products.status (stock-health, unrelated concept) and independent per shop, since the same product can be listed differently across multiple simultaneously-connected shops.';

COMMIT;
