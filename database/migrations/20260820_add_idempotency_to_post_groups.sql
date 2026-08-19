BEGIN;

-- Studio -> Post end-to-end audit pass (2026-08-20), item #2: closes the
-- idempotency gap confirmed during the audit -- previously nothing
-- prevented a double-click, network retry, or duplicate-submit race from
-- creating two separate post_groups (and their full publishing_jobs
-- fan-out) for what the Owner intended as one action, i.e. duplicate real
-- Facebook/Instagram posts. Both columns nullable -- existing rows
-- (checked: 2 as of this migration) get NULL, unaffected. Postgres
-- treats multiple NULLs as non-conflicting under a UNIQUE constraint, so
-- this is safe to add without any data cleanup.
--
-- Scoped to (tenant_id, idempotency_key) only, no separate operation_type
-- column -- post_groups itself already IS the "post now" operation type
-- (scheduling never touches this table, see studio_scheduled_posts'
-- own idempotency migration for that operation type's equivalent).
ALTER TABLE post_groups
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS payload_hash TEXT;

ALTER TABLE post_groups
  ADD CONSTRAINT post_groups_tenant_idempotency_key_unique
  UNIQUE (tenant_id, idempotency_key);

COMMENT ON COLUMN post_groups.idempotency_key IS
  'Client-generated key (one per Post-now confirmation dialog open, not per network attempt) -- a resubmission with the same key returns the existing post_groups/publishing_jobs instead of creating duplicates. NULL for rows created before this column existed.';
COMMENT ON COLUMN post_groups.payload_hash IS
  'SHA-256 of a server-computed, secret-free canonical JSON of the request (sorted socialAccountIds, caption, studioAssetId, mediaType, file name/size -- never raw file bytes or any token). Used to detect "same idempotency_key, different content", which is answered with 409 Conflict, never a silent reuse of stale content.';

COMMIT;
