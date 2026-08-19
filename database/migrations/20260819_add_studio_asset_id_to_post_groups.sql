BEGIN;

-- Studio -> Post tab bugfixes (2026-08-19): lets the "library" asset
-- picker (StudioPostTab.tsx) tell which assets have actually been posted
-- already (badge, not hidden -- an Owner may legitimately want to reuse
-- a good photo for another campaign/channel later). Nullable/optional:
-- only set when the post came from a selected library asset, stays NULL
-- for an ad-hoc upload posted directly without ever being added to the
-- library (see studio_assets_source_check -- 'upload' source rows also
-- exist for the OTHER half of this bugfix pass, an ad-hoc file schedule
-- gets promoted into a real studio_assets row first).
ALTER TABLE post_groups
  ADD COLUMN IF NOT EXISTS studio_asset_id BIGINT REFERENCES studio_assets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS post_groups_studio_asset_id_idx
  ON post_groups(studio_asset_id);

COMMENT ON COLUMN post_groups.studio_asset_id IS
  'Which studio_assets row this post used, if it was posted from the library picker (not an ad-hoc upload posted directly). Used by GET /api/app/studio/assets to mark an asset "posted already" in StudioPostTab.tsx''s picker.';

COMMIT;
