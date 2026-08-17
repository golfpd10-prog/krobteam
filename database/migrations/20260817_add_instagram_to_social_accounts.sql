BEGIN;

-- Self-use Instagram connection (Standard Access, Instagram Login --
-- 2026-08-17). No OAuth connect/callback flow exists for this yet
-- (deliberately, per Owner scope: Advanced Access + a real OAuth dialog
-- would be needed for other tenants to connect their own Instagram
-- account, out of scope here) -- the token is obtained externally and
-- seeded directly into this table (see seed-instagram-account.js, run
-- once). Reuses page_id/page_name/access_token_ciphertext/
-- access_token_iv/expires_at/status/last_validated_at as-is: page_id
-- holds the Instagram Business Account id (INSTAGRAM_BUSINESS_ACCOUNT_ID),
-- page_name holds the IG username, same AES-256-GCM encryption via
-- token-encryption.ts. expires_at follows Instagram's real 60-day
-- long-lived-token policy (not Facebook's 365-day retention policy) --
-- see the new refresh-instagram-token cron for how this gets kept
-- current instead of silently expiring.
ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_platform_check;

ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_platform_check
    CHECK (platform IN ('facebook', 'instagram'));

COMMIT;
