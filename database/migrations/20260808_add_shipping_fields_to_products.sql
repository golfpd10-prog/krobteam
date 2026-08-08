BEGIN;

-- Round 6 Products form rebuild, section 3 (การจัดส่ง). Owner's exact
-- spec: น้ำหนักพัสดุ (weight + unit dropdown: กรัม/กิโลกรัม), การเก็บเงิน
-- ปลายทาง (COD) toggle. Neither existed before.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS package_weight NUMERIC(10, 3);

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS package_weight_unit TEXT NOT NULL DEFAULT 'gram';

ALTER TABLE products
  ADD CONSTRAINT products_package_weight_unit_check
  CHECK (package_weight_unit IN ('gram', 'kilogram'));

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS cod_enabled BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN products.package_weight IS
  'Optional -- NULL until the Owner fills it in. Unit is package_weight_unit.';
COMMENT ON COLUMN products.cod_enabled IS
  'การเก็บเงินปลายทาง (COD) toggle, defaults off.';

COMMIT;
