BEGIN;

-- Round 6 Products form rebuild, section 2 (ข้อมูลการขาย). Owner's exact
-- spec for both the no-variant and variant-combination-row cases:
-- ราคาโปรโมชั่น and Barcode alongside the existing price/SKU -- neither
-- existed before. Applied to both products (the no-variant case) and
-- product_variants (each generated combination row is its own variant
-- row, same shape).
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS promo_price NUMERIC(12, 2);

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS barcode TEXT;

ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS promo_price NUMERIC(12, 2);

ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS barcode TEXT;

COMMENT ON COLUMN products.promo_price IS
  'Optional promotional price, NULL when not running a promo. Round 6 form rebuild.';
COMMENT ON COLUMN products.barcode IS
  'Optional barcode, separate from sku (SKU is the internal code, barcode is what a scanner reads). Round 6 form rebuild.';

COMMIT;
