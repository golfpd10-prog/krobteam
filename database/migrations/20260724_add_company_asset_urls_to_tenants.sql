BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS signature_url TEXT,
  ADD COLUMN IF NOT EXISTS stamp_url TEXT;

COMMENT ON COLUMN tenants.logo_url IS
  'URL (under /media/...) of a real logo image the Owner uploaded from their computer on the "ข้อมูลบริษัท" page. Takes precedence over logo_key (the emoji/color swatch) when set; null until the Owner uploads one.';

COMMENT ON COLUMN tenants.signature_url IS
  'URL (under /media/...) of a signature image the Owner uploaded on the "ข้อมูลบริษัท" page. Null until the Owner uploads one.';

COMMENT ON COLUMN tenants.stamp_url IS
  'URL (under /media/...) of a company stamp/seal image the Owner uploaded on the "ข้อมูลบริษัท" page. Null until the Owner uploads one.';

COMMIT;
