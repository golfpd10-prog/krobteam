BEGIN;

-- Lazada product-catalog import (2026-08-13). product_shop_listings.
-- external_listing_id already covers the product-level link (Lazada's
-- item_id, one row per (product, shop)) -- see
-- 20260804_create_product_shop_listings.sql. But a single Lazada item can
-- have several SKUs (skus[], each its own SkuId), which map to individual
-- product_variants rows, not the parent product row -- there was nowhere
-- to record *that* stable id. SellerSku (-> product_variants.sku) is
-- usable for matching too, but it's seller-editable on Lazada's side;
-- SkuId is Lazada's own immutable numeric id, so it's the more durable
-- idempotency key for re-running the import.
ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS lazada_sku_id BIGINT;

-- Partial, not plain UNIQUE, so every pre-existing/manually-created
-- variant (lazada_sku_id IS NULL) doesn't collide with every other one --
-- same pattern as connected_shops.external_account_id.
CREATE UNIQUE INDEX IF NOT EXISTS product_variants_tenant_lazada_sku_id_idx
  ON product_variants(tenant_id, lazada_sku_id)
  WHERE lazada_sku_id IS NOT NULL;

COMMENT ON COLUMN product_variants.lazada_sku_id IS
  'Lazada''s own SkuId for the SKU this variant was imported from (see fetchLazadaProducts/lazada-product-import.ts). NULL for manually-created variants and any variant not sourced from Lazada. Matched on re-import to update in place instead of duplicating.';

COMMIT;
