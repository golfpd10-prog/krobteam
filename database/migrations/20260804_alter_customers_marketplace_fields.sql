BEGIN;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS address TEXT;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS external_customer_id TEXT;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS order_count INTEGER NOT NULL DEFAULT 0;

-- Lookup shape a future order-sync auto-match would actually use: "does
-- this tenant already have a customer for this external buyer ID on this
-- channel". Composite, not a bare index on external_customer_id alone --
-- a Shopee buyer_id and a Lazada buyer_id live in unrelated ID spaces and
-- could coincidentally collide as raw strings, so channel must be part of
-- the match, not just tenant_id + external_customer_id.
CREATE INDEX IF NOT EXISTS customers_external_lookup_idx
  ON customers(tenant_id, channel, external_customer_id)
  WHERE external_customer_id IS NOT NULL;

COMMENT ON COLUMN customers.address IS
  'KrobMarketplace (2026-08-04) -- shipping address, populated from a synced order or entered manually. NULL for pre-existing manually-added customers.';
COMMENT ON COLUMN customers.external_customer_id IS
  'KrobMarketplace (2026-08-04) -- the platform''s own buyer ID (Shopee/Lazada), used to detect the same real-world customer across multiple orders on that channel. NULL for customers added before Marketplace existed, or added manually with no platform buyer ID.';
COMMENT ON COLUMN customers.order_count IS
  'KrobMarketplace (2026-08-04) -- denormalized count of orders.customer_id rows for this customer, maintained by application code on order insert (no DB trigger) since order sync is the only writer. Not backfilled for existing rows -- there are no orders yet for any pre-existing customer.';

COMMIT;
