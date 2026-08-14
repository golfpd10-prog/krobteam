BEGIN;

-- 2026-08-14, Owner-reported discrepancy: "ยอดขาย" (orders.total_amount)
-- is Lazada's gross order.price (list price), but Lazada's own Seller
-- Center shows a smaller net figure per order too -- confirmed live
-- (shop id=9): /orders/items/get's paid_price = item_price - voucher_
-- amount, exact with zero deviation across 5 real orders checked. This
-- is the actual amount the buyer paid after vouchers, not what the
-- seller nets after Lazada's commission (no commission field exists
-- anywhere in the Order API -- see Part B research, same day).
--
-- net_amount is nullable and deliberately separate from total_amount
-- (not a replacement) -- total_amount stays Lazada's gross order.price
-- (or the manual-order total, which has no voucher concept at all and
-- will never populate net_amount). NULL for every manual order and every
-- order synced before this column existed, until the one-time backfill
-- (re-calls /orders/items/get per stored external_order_id) runs.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS net_amount NUMERIC(12, 2);

-- Lazada's own enum (COD/PROMPTPAY/PAY_LATER/MIXEDCARD/... -- confirmed
-- live, not exhaustively documented) -- stored as-is, not normalized
-- into a CHECK-constrained set, since Lazada can introduce a new value
-- at any time and this app has no reason to reject an order over it.
-- NULL for manual orders (no payment-method concept) and any order
-- synced before this column existed, until backfilled.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT;

COMMENT ON COLUMN orders.net_amount IS
  'Sum of item-level paid_price (item_price minus vouchers) from Lazada''s /orders/items/get -- the amount the buyer actually paid, not the seller''s post-commission payout. NULL for manual orders and any Lazada order not yet backfilled.';
COMMENT ON COLUMN orders.payment_method IS
  'Lazada''s own payment_method value from /orders/get (e.g. COD, PROMPTPAY, PAY_LATER, MIXEDCARD), stored verbatim. NULL for manual orders and any Lazada order not yet backfilled.';

COMMIT;
