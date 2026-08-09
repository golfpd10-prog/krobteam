BEGIN;

-- Round 6 Commerce table redesign: "การดำเนินการเพิ่มเติม" dropdown needs a
-- หมายเหตุ (note) action -- no note/notes column existed on orders before
-- (customers.note is a different, per-customer field, unrelated).
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS note TEXT;

COMMENT ON COLUMN orders.note IS
  'Free-text Owner note on the order, set via the "การดำเนินการเพิ่มเติม" dropdown. NULL until set.';

COMMIT;
