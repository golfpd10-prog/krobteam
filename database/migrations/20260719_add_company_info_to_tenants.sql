BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS contact_email TEXT,
  ADD COLUMN IF NOT EXISTS tax_id TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS logo_key TEXT NOT NULL DEFAULT 'coffee';

COMMENT ON COLUMN tenants.contact_phone IS
  'Owner-entered shop contact phone number, shown on the Owner Mode "ข้อมูลบริษัท" page. Null until the Owner fills it in.';

COMMENT ON COLUMN tenants.contact_email IS
  'Owner-entered shop contact email, shown on the Owner Mode "ข้อมูลบริษัท" page. Null until the Owner fills it in.';

COMMENT ON COLUMN tenants.tax_id IS
  'Owner-entered tax ID (เลขประจำตัวผู้เสียภาษี), shown on the Owner Mode "ข้อมูลบริษัท" page. Null until the Owner fills it in.';

COMMENT ON COLUMN tenants.address IS
  'Owner-entered shop address, shown on the Owner Mode "ข้อมูลบริษัท" page. Null until the Owner fills it in.';

COMMENT ON COLUMN tenants.logo_key IS
  'Selected key from the fixed emoji/color swatch palette in src/lib/company-logo.ts -- there is no real file upload, matching docs/owner-mode-mockup-v3.html''s logo picker. Drives the avatar shown in OwnerTopbar.';

COMMIT;
