BEGIN;

CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'good',
  emoji TEXT NOT NULL DEFAULT '📦',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT products_status_check
    CHECK (status IN ('good', 'neutral', 'warning', 'critical')),
  CONSTRAINT products_tenant_sku_key UNIQUE (tenant_id, sku)
);

CREATE INDEX IF NOT EXISTS products_tenant_id_idx ON products(tenant_id);

COMMENT ON TABLE products IS
  'Manual product/menu entries an Owner adds via /app/products (Phase E). No POS/sales-channel integration exists yet, so there is deliberately no "units sold" column here -- the dashboard bestseller card must never rank by or display a faked sales figure.';

COMMIT;
