BEGIN;

CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customers_channel_check
    CHECK (channel IN ('storefront', 'line_oa', 'shopee', 'facebook'))
);

CREATE INDEX IF NOT EXISTS customers_tenant_id_idx ON customers(tenant_id);

COMMENT ON TABLE customers IS
  'Manual customer entries an Owner adds via /app/customers (Phase F). No POS/sales-channel integration exists yet, so there is deliberately no customer code column here -- CUS-XXXX is derived from id at read time (see customerCode() in owner-customers.ts) instead of being a stored, independently-generated field.';

COMMIT;
