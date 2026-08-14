BEGIN;

-- Per-variant stock health (2026-08-13, Owner feedback after the Lazada
-- import): mirrors products.status exactly -- same enum, same meaning
-- (physical stock count at this specific granularity), not a listing/
-- lifecycle concept. Chosen over a manual lifecycle-style flag because
-- the concrete problem this solves ("one size sold out while its
-- siblings aren't") is unambiguously a stock-quantity question, the same
-- one products.status already answers at the parent level -- and
-- product_variants has no lifecycle_status equivalent at all (a
-- product's listing state is a whole-product concept, not per-SKU, so
-- there's nothing to mirror there).
--
-- NOT NULL DEFAULT 'good', matching products.status's own column exactly
-- (see 20260719_create_products.sql) -- every existing row gets backfilled
-- to its real computed value in the same pass this migration ships in, so
-- there's never actually a row that needed the nullable/unknown state a
-- bare DEFAULT wouldn't already cover.
ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'good';

ALTER TABLE product_variants
  ADD CONSTRAINT product_variants_status_check
  CHECK (status IN ('good', 'neutral', 'warning', 'critical'));

COMMENT ON COLUMN product_variants.status IS
  'Per-variant stock health, same enum/meaning as products.status but at SKU granularity. Owner-facing manual create/edit doesn''t set this yet (defaults to good, matching products.status''s own create-form behavior) -- currently only computed by the Lazada import, from that variant''s own stock count.';

COMMIT;
