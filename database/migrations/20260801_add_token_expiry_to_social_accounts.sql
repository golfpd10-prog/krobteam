BEGIN;

ALTER TABLE social_accounts
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_status_check
    CHECK (status IN ('active', 'expiring_soon', 'inactive'));

CREATE INDEX IF NOT EXISTS social_accounts_status_expires_at_idx
  ON social_accounts(status, expires_at);

COMMENT ON COLUMN social_accounts.expires_at IS
  'When the stored Page access token stops being trusted, per our own 365-day retention policy (matches TikTok/Lazada/Shopee) -- set at connect time (facebook/select/route.ts) from Graph API''s /debug_token data.expires_at when Facebook reports one, or created_at + 365 days when Facebook reports the token as non-expiring (the common case for Page tokens derived from a long-lived user token). Never recomputed automatically; only a fresh reconnect resets it.';

COMMENT ON COLUMN social_accounts.last_validated_at IS
  'Last time /debug_token was actually called for this row -- set alongside expires_at at connect time. Distinct from expires_at so a future "revalidate without full reconnect" path has somewhere to record its own check without touching the expiry policy field.';

COMMENT ON COLUMN social_accounts.status IS
  'active | expiring_soon (< 14 days left, set by the daily /api/system/publishing/check-token-expiry sweep) | inactive (past expires_at -- posting through this Page is rejected until the Owner reconnects it, which re-inserts with status reset to active via the existing ON CONFLICT upsert).';

COMMIT;
