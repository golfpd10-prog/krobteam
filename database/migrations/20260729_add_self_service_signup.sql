BEGIN;

-- Self-service signup (/signup) needs a way to gate login until the Owner's
-- email is confirmed. Existing accounts were all created by direct SQL
-- insert (never went through email verification), so they're backfilled to
-- verified=true below rather than defaulting the column to true, which
-- would silently skip verification for future signups too.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;

UPDATE users SET email_verified = true;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id BIGSERIAL PRIMARY KEY,

  user_id BIGINT NOT NULL
    REFERENCES users(id)
    ON DELETE CASCADE,

  -- SHA-256 of the token in the emailed link, same pattern as
  -- user_sessions.token_hash -- the raw token is never persisted.
  token_hash TEXT NOT NULL UNIQUE,

  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS email_verification_tokens_user_id_idx
  ON email_verification_tokens(user_id);

CREATE INDEX IF NOT EXISTS email_verification_tokens_token_hash_idx
  ON email_verification_tokens(token_hash);

-- Onboarding wizard (Phase C) needs to know "has this tenant ever
-- finished-or-skipped onboarding" independent of how many KB documents
-- exist later (an Owner deleting all their documents afterward shouldn't
-- bring the wizard back).
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;

COMMENT ON COLUMN users.email_verified IS
  'Set true once the Owner clicks the emailed verification link after /signup. Backfilled true for all pre-signup accounts (created by direct SQL insert). Login is blocked while false.';

COMMENT ON TABLE email_verification_tokens IS
  'Single-use, time-limited tokens emailed via Resend for /signup email verification. token_hash is SHA-256 of the raw token; the raw token is never persisted.';

COMMENT ON COLUMN tenants.onboarding_completed_at IS
  'Set when the Owner finishes or skips the post-signup onboarding wizard (Phase C). Null means the wizard should still be shown on next /app load.';

COMMIT;
