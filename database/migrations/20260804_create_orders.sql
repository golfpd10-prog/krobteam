BEGIN;

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES connected_shops(id) ON DELETE CASCADE,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  -- Platform's own order number. NULL for a manually-entered order (no
  -- platform to assign one) -- see the partial unique index below, which
  -- only enforces uniqueness where this is actually populated.
  external_order_id TEXT,
  items JSONB NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid',
  courier TEXT,
  tracking_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT orders_status_check
    CHECK (status IN (
      'to_print', 'awaiting_pickup', 'in_transit', 'delivered',
      'completed', 'failed', 'unpaid', 'paused', 'cancelled', 'returned'
    ))
);

CREATE INDEX IF NOT EXISTS orders_tenant_id_idx ON orders(tenant_id);
CREATE INDEX IF NOT EXISTS orders_shop_id_idx ON orders(shop_id);
CREATE INDEX IF NOT EXISTS orders_customer_id_idx ON orders(customer_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status);

-- Defends a future syncShopeeOrders()/syncLazadaOrders() against
-- double-importing the same platform order on a retried/overlapping sync
-- run -- same partial-unique-index dedup pattern already used for
-- topup_requests (20260803_create_topup_requests.sql), a real duplicate-
-- submission failure mode discovered empirically in that feature. Partial
-- (WHERE external_order_id IS NOT NULL) so manual orders, which never have
-- one, aren't affected.
CREATE UNIQUE INDEX IF NOT EXISTS orders_shop_external_id_unique
  ON orders(shop_id, external_order_id)
  WHERE external_order_id IS NOT NULL;

COMMENT ON TABLE orders IS
  'One row per order, from any connected_shops platform or entered manually (KrobMarketplace, 2026-08-04). items is a JSONB snapshot of what was ordered (product/variant name, qty, unit price) at order time -- deliberately not FK''d to products/product_variants row-by-row, since a platform order payload doesn''t map cleanly to internal product IDs and the product/price at order time must stay stable even if the catalog changes later. status covers both fulfillment (to_print..delivered/completed) and non-fulfillment terminal states (failed/unpaid/paused/cancelled/returned) in one column -- see src/lib/marketplace-types.ts for the label mapping.';

COMMIT;
