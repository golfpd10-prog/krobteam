BEGIN;

CREATE TABLE IF NOT EXISTS tenant_credits (
  tenant_id BIGINT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT tenant_credits_balance_check CHECK (balance >= 0)
);

CREATE TABLE IF NOT EXISTS credit_transactions (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  type VARCHAR(30) NOT NULL,
  reference_id BIGINT,
  balance_after INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT credit_transactions_amount_nonzero_check CHECK (amount <> 0),
  CONSTRAINT credit_transactions_type_check CHECK (
    type IN ('studio_image', 'studio_video', 'studio_edit', 'topup', 'manual_adjustment')
  )
);

CREATE INDEX IF NOT EXISTS credit_transactions_tenant_id_idx ON credit_transactions(tenant_id);

COMMENT ON TABLE tenant_credits IS
  'One row per tenant holding its current KrobStudio credit balance. Owners start at 0 -- no auto-grant. Rows are created lazily by addCredits()/deductCredits() (src/lib/credits.ts), not at tenant creation.';
COMMENT ON TABLE credit_transactions IS
  'Append-only ledger of every credit addition/deduction, written atomically alongside the tenant_credits balance update it corresponds to. amount is signed (positive = topup/refund, negative = spend); balance_after is the tenant_credits.balance snapshot immediately after this transaction, for audit/debugging without replaying the whole ledger.';

COMMIT;
