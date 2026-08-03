BEGIN;

CREATE TABLE IF NOT EXISTS topup_requests (
  id BIGSERIAL PRIMARY KEY,

  tenant_id BIGINT NOT NULL
    REFERENCES tenants(id)
    ON DELETE CASCADE,

  request_type VARCHAR(10) NOT NULL,
  amount_baht NUMERIC(12, 2) NOT NULL,

  -- Bundle credit count (e.g. '100', '300', '700') when request_type =
  -- 'credit', or a package slug (e.g. 'starter', 'growth', 'business') when
  -- request_type = 'package' -- TEXT rather than two separate columns since
  -- exactly one of the two meanings ever applies per row and both are
  -- fundamentally just an opaque identifier from the Owner's tab selection.
  credits_or_package_id TEXT NOT NULL,

  slip_image_url TEXT NOT NULL,

  verification_status VARCHAR(10) NOT NULL DEFAULT 'pending',

  -- Full raw SlipOK response verbatim, success or failure -- SlipOK's own
  -- API only confirms a slip is authentic, it does not check the receiving
  -- account or reject duplicates (confirmed empirically: the same slip
  -- verified twice both returned success:true) -- those checks are ours,
  -- and this column is what makes them auditable/debuggable after the
  -- fact instead of trusting only our own pass/fail verdict.
  slipok_response JSONB,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ,

  CONSTRAINT topup_requests_request_type_check CHECK (
    request_type IN ('credit', 'package')
  ),
  CONSTRAINT topup_requests_verification_status_check CHECK (
    verification_status IN ('pending', 'verified', 'failed')
  ),
  CONSTRAINT topup_requests_amount_baht_check CHECK (amount_baht > 0)
);

CREATE INDEX IF NOT EXISTS topup_requests_tenant_id_idx
  ON topup_requests (tenant_id);

-- Belt-and-suspenders duplicate guard in addition to the application-level
-- check before insert -- SlipOK itself doesn't dedupe (see above), so
-- nothing else in this system would catch a raced double-submit of the
-- same slip without this. Partial + expression index: only ever enforced
-- among rows that actually passed verification, keyed by SlipOK's own
-- transaction reference.
CREATE UNIQUE INDEX IF NOT EXISTS topup_requests_verified_transref_idx
  ON topup_requests ((slipok_response -> 'data' ->> 'transRef'))
  WHERE verification_status = 'verified';

COMMENT ON TABLE topup_requests IS
  'Audit trail of every KrobStudio credit/package top-up attempt via slip upload, verified against SlipOK (src/app/api/app/billing/topup/verify-slip/route.ts). Every attempt is recorded here, pass or fail -- there is no separate pending-admin-review state, verification is synchronous and immediate (see slipok_response for why SlipOK is authenticity-only, not our full business-rule check).';

COMMIT;
