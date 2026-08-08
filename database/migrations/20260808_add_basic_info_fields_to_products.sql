BEGIN;

-- Round 6 Products form rebuild, section 1 (ข้อมูลพื้นฐาน). Owner's exact
-- spec: up to 5 product images (first = display image), เลขจดแจ้ง อ.ย.
-- (optional), วิดีโอ (optional). None of these existed before -- the old
-- form only had a single emoji field standing in for a product image.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS images TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE products
  ADD CONSTRAINT products_images_max_check
  CHECK (array_length(images, 1) IS NULL OR array_length(images, 1) <= 5);

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS fda_registration_number TEXT;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS video_url TEXT;

COMMENT ON COLUMN products.images IS
  'Up to 5 image URLs (see saveMediaFile), first = the display image shown on the product listing. Empty array is valid (falls back to the emoji/color thumb).';
COMMENT ON COLUMN products.fda_registration_number IS
  'เลขจดแจ้ง อ.ย. -- optional, free text, no format validation (formats vary by product category).';
COMMENT ON COLUMN products.video_url IS
  'Optional single product video URL, same media storage as images.';

COMMIT;
