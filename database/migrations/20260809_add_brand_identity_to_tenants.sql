BEGIN;

-- Round 6 P1-5: Company's new "ตัวตนแบรนด์" (Brand Identity) tab --
-- tone_of_voice is one of a fixed 4-preset app-layer enum (see
-- BRAND_TONE_VALUES in brand-identity-types.ts), not a DB CHECK
-- constraint, same convention as products.category (no lookup table
-- exists, kept flexible). All three columns are null/empty until the
-- Owner fills them in -- nothing reads them yet outside this tab's own
-- live preview.
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS tone_of_voice TEXT,
  ADD COLUMN IF NOT EXISTS target_audience TEXT,
  ADD COLUMN IF NOT EXISTS brand_keywords TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN tenants.tone_of_voice IS
  'One of BRAND_TONE_VALUES (brand-identity-types.ts) -- Owner-selected preset on Company''s "ตัวตนแบรนด์" tab. Null until the Owner picks one.';

COMMENT ON COLUMN tenants.target_audience IS
  'Free-text กลุ่มลูกค้าเป้าหมาย from Company''s "ตัวตนแบรนด์" tab. Null until the Owner fills it in.';

COMMENT ON COLUMN tenants.brand_keywords IS
  'Removable keyword chips ("คำที่แบรนด์ใช้เป็นประจำ") from Company''s "ตัวตนแบรนด์" tab. Empty array until the Owner adds any.';

COMMIT;
