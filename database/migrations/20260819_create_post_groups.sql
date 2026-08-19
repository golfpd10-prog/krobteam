BEGIN;

-- Multi-channel posting (2026-08-19): one Studio "Post" action can now
-- target several social channels at once (e.g. a Facebook Page AND an
-- Instagram account) sharing one caption/media -- post_groups is the
-- parent, publishing_jobs (unchanged otherwise) gets a nullable FK back
-- to it. Nullable/backward-compatible on purpose: every publishing_jobs
-- row created before this ships has no group, and single-channel posts
-- going forward still get a post_groups row (uniform, not optional) so
-- "was this posted alongside anything else" is always answerable from
-- the same column.
CREATE TABLE IF NOT EXISTS post_groups (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  caption TEXT,
  media_url TEXT NOT NULL,
  media_type TEXT NOT NULL,
  created_by BIGINT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT post_groups_media_type_check
    CHECK (media_type IN ('image', 'video'))
);

CREATE INDEX IF NOT EXISTS post_groups_tenant_id_idx
  ON post_groups(tenant_id);

ALTER TABLE publishing_jobs
  ADD COLUMN IF NOT EXISTS post_group_id BIGINT REFERENCES post_groups(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS publishing_jobs_post_group_id_idx
  ON publishing_jobs(post_group_id);

COMMENT ON TABLE post_groups IS
  'Parent record for one Studio "Post" action -- the shared caption/media that fanned out into one or more per-channel publishing_jobs rows (see publishing_jobs.post_group_id). Media is saved once here even when multiple channels were selected.';
COMMENT ON COLUMN publishing_jobs.post_group_id IS
  'Which post_groups row this per-channel job belongs to. NULL for rows created before 2026-08-19 (single-channel-only publish flow, no grouping concept existed yet).';

COMMIT;
