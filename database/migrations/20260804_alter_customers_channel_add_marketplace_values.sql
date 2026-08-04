BEGIN;

-- Discovered as a hard blocker while wiring order->customer auto-match
-- (KrobMarketplace, 2026-08-04): the existing channel CHECK
-- (storefront/line_oa/shopee/facebook, see 20260719_create_customers.sql)
-- has no value for a Lazada-originated customer, and none for a manually-
-- entered order either (connected_shops.platform = 'manual'). Without
-- this, auto-creating a customer from either would fail the CHECK
-- constraint outright -- not a hypothetical, a real INSERT failure for 2
-- of the 3 supported shop platforms. Purely additive (widens the allowed
-- set, doesn't touch the 4 existing values or any existing row).
ALTER TABLE customers
  DROP CONSTRAINT customers_channel_check;

ALTER TABLE customers
  ADD CONSTRAINT customers_channel_check
  CHECK (channel IN (
    'storefront', 'line_oa', 'shopee', 'facebook', 'lazada', 'manual'
  ));

COMMIT;
