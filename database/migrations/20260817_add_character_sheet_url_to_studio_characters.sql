BEGIN;

-- Story mode (2026-08-17) -- multi-pose/multi-expression turnaround sheet
-- used as Kling's Elements frontal_image_url, distinct from the existing
-- reference_image_url (a single portrait, used by the single-subject
-- Veo/image flow). Nullable and separate rather than reusing
-- reference_image_url: they're structurally different images feeding
-- structurally different generation paths, and a character created by
-- one flow won't have the other populated -- Story mode's character
-- picker checks this column specifically and offers to generate one if
-- it's null, rather than silently reusing a single-portrait image that
-- tested worse for Kling's Elements feature (see this project's
-- exploratory testing, 2026-08-16).
ALTER TABLE studio_characters
  ADD COLUMN IF NOT EXISTS character_sheet_url TEXT;

COMMENT ON COLUMN studio_characters.character_sheet_url IS
  'Multi-pose/multi-expression turnaround sheet (gpt-image-2), used as Kling Elements'' frontal_image_url for Story mode. Null until generated -- a character may have reference_image_url, character_sheet_url, both, or neither depending on which flow created/enriched it.';

COMMIT;
