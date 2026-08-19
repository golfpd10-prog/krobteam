BEGIN;

-- Studio -> Post end-to-end audit pass (2026-08-20), item #2 (Schedule side):
-- same double-click / retry / duplicate-submit gap as post_groups, but for
-- the "ตั้งเวลา" bookmark flow. Scoped to (tenant_id, social_account_id,
-- idempotency_key) rather than just (tenant_id, idempotency_key) because
-- one multi-channel Schedule submission inserts one row PER selected
-- channel here (no parent/group table for schedules, see this table's
-- own existing doc comment) -- the client reuses the same key across all
-- of those rows, so the key alone can't be the whole story or it would
-- block legitimate channel B after channel A's row already used it.
--
-- Both columns nullable, existing rows (checked: 1 as of this migration)
-- get NULL and are unaffected; Postgres allows multiple NULLs under a
-- UNIQUE index.
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS payload_hash TEXT;

ALTER TABLE studio_scheduled_posts
  ADD CONSTRAINT studio_scheduled_posts_tenant_account_idempotency_key_unique
  UNIQUE (tenant_id, social_account_id, idempotency_key);

COMMENT ON COLUMN studio_scheduled_posts.idempotency_key IS
  'Client-generated key, one per Schedule confirmation dialog open, shared across every channel row created by that one submission. A resubmission with the same key (and same per-channel payload_hash) returns the existing rows instead of creating duplicate bookmarks. NULL for rows created before this column existed.';
COMMENT ON COLUMN studio_scheduled_posts.payload_hash IS
  'SHA-256 of a server-computed, secret-free canonical JSON of this row''s own request slice (social_account_id, caption, studio_asset_id, studio_product_id, scheduled_at). Same key + different hash for a given (tenant, account) is answered with 409 Conflict.';

COMMIT;
