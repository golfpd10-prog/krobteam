BEGIN;

-- Round 6 (Owner confirmed, 2026-08-08): a separate lifecycle-status axis
-- for the Products list tabs (ทั้งหมด/วางขาย/ตรวจสอบ/ต้องสนใจ/ปิด/ร่าง/ลบ)
-- requested in Round 5's P1-6. Deliberately NOT reusing products.status --
-- that column is a stock-health indicator (good/neutral/warning/critical,
-- see products_status_check) already relied on by the Dashboard and
-- ProductStatusBadge; conflating the two would break that meaning. "ลบ"
-- (deleted) is a real status value here rather than a hard DELETE/separate
-- soft-delete flag, since the Owner's spec treats it as just another tab
-- to filter into, not a distinct concept.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'published';

ALTER TABLE products
  ADD CONSTRAINT products_lifecycle_status_check
  CHECK (lifecycle_status IN ('published', 'reviewing', 'needs_attention', 'closed', 'draft', 'deleted'));

COMMENT ON COLUMN products.lifecycle_status IS
  'Independent of the stock-health status column. published=วางขาย, reviewing=ตรวจสอบ, needs_attention=ต้องสนใจ, closed=ปิด, draft=ร่าง, deleted=ลบ. Existing rows default to published (already-live products before this column existed).';

COMMIT;
