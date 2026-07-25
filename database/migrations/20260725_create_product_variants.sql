BEGIN;

CREATE TABLE IF NOT EXISTS product_variants (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  option_label TEXT NOT NULL,
  option_value TEXT NOT NULL,
  sku TEXT NOT NULL,
  price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_variants_tenant_sku_key UNIQUE (tenant_id, sku)
);

CREATE INDEX IF NOT EXISTS product_variants_tenant_id_idx ON product_variants(tenant_id);
CREATE INDEX IF NOT EXISTS product_variants_product_id_idx ON product_variants(product_id);

COMMENT ON TABLE product_variants IS
  'Free-form named options per product (e.g. "ไซส์"/"M", "สี"/"แดง") -- Owner names both the option label and its value themselves, no fixed size/color enum. Each variant has its own SKU/price/stock, independent of the parent product row (which stays the base/default price+stock for a product with no variants).';

COMMIT;
