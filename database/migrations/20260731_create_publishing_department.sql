BEGIN;

CREATE TABLE IF NOT EXISTS social_accounts (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'facebook',
  page_id TEXT NOT NULL,
  page_name TEXT NOT NULL,
  access_token_ciphertext TEXT NOT NULL,
  access_token_iv TEXT NOT NULL,
  connected_by BIGINT NOT NULL REFERENCES users(id),
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT social_accounts_platform_check
    CHECK (platform IN ('facebook')),
  CONSTRAINT social_accounts_tenant_page_unique
    UNIQUE (tenant_id, platform, page_id)
);

CREATE INDEX IF NOT EXISTS social_accounts_tenant_id_idx
  ON social_accounts(tenant_id);

COMMENT ON TABLE social_accounts IS
  'Connected social platform Pages an Owner can publish to. Facebook only for now (Publishing Department MVP, 2026-07-31) -- platform column exists so TikTok/Instagram can be added later without another migration, but is constrained to facebook until those are actually built. access_token_ciphertext/access_token_iv hold an AES-256-GCM-encrypted long-lived Page access token (see src/lib/token-encryption.ts, key from TOKEN_ENCRYPTION_KEY) -- never stored in plaintext.';

CREATE TABLE IF NOT EXISTS publishing_jobs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  social_account_id BIGINT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  caption TEXT,
  media_url TEXT,
  media_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  facebook_post_id TEXT,
  error_message TEXT,
  posted_at TIMESTAMPTZ,
  created_by BIGINT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT publishing_jobs_media_type_check
    CHECK (media_type IN ('image', 'video')),
  CONSTRAINT publishing_jobs_status_check
    CHECK (status IN ('pending', 'posted', 'failed'))
);

CREATE INDEX IF NOT EXISTS publishing_jobs_tenant_id_idx
  ON publishing_jobs(tenant_id);
CREATE INDEX IF NOT EXISTS publishing_jobs_social_account_id_idx
  ON publishing_jobs(social_account_id);

COMMENT ON TABLE publishing_jobs IS
  'One row per manual publish attempt from /app/publishing (Publishing Department MVP, 2026-07-31). Deliberately standalone -- not connected to marketing_workflows/content_items or any QA gate/mali_content_review. media_url is the internal /media/... reference to the uploaded file (src/lib/media-storage.ts), kept for the Owner''s own record; the actual Facebook post is a direct multipart upload of the file bytes straight to the Graph API, not a fetch of this URL, so this app does not need to be internet-reachable for posting to succeed.';

COMMIT;
