BEGIN;

CREATE TABLE IF NOT EXISTS facebook_pending_connections (
  id BIGSERIAL PRIMARY KEY,
  selection_token TEXT NOT NULL,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connected_by BIGINT NOT NULL REFERENCES users(id),
  pages_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT facebook_pending_connections_selection_token_unique
    UNIQUE (selection_token)
);

CREATE INDEX IF NOT EXISTS facebook_pending_connections_expires_at_idx
  ON facebook_pending_connections(expires_at);

COMMENT ON TABLE facebook_pending_connections IS
  'Short-lived staging area between the Facebook OAuth callback and the Owner''s Page-selection confirmation (/app/publishing/connect/select) -- introduced 2026-08-01 so Pages the Owner does not select are never written to social_accounts at all, not inserted-then-deleted. pages_json holds each candidate Page''s id/name plus its access token already AES-256-GCM-encrypted (never plaintext, even transiently) -- see src/lib/token-encryption.ts. Rows are single-use: deleted immediately on confirm/cancel, and any row past expires_at is opportunistically swept by the routes that touch this table (no scheduled job exists for this app).';

COMMIT;
