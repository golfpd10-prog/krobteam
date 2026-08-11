BEGIN;

-- Owner-set override for the name shown in Company -> การเชื่อมต่อ and every
-- Commerce page (Orders/Shipping/Products) -- separate from shop_name,
-- which stays whatever the platform itself reports (e.g. Lazada's
-- `account` field, often an email/username, not a real shop name -- see
-- the incident this fixes: connected_shops.id=7 shows
-- "pdlyo01@gmail.com" as its shop_name today). NULL means "no override,
-- show shop_name" -- callers resolve the effective name via
-- COALESCE(display_name, shop_name), never overwrite shop_name itself, so
-- a reconnect (upsertConnectedShopCredentials's ON CONFLICT ... DO UPDATE)
-- can keep refreshing shop_name from the platform without ever clobbering
-- an Owner's custom name.
ALTER TABLE connected_shops
  ADD COLUMN IF NOT EXISTS display_name TEXT;

COMMENT ON COLUMN connected_shops.display_name IS
  'Owner-set display override, shown instead of shop_name everywhere a shop name is rendered. NULL = no override, fall back to shop_name. Set via PATCH /api/app/commerce/shops/[id].';

COMMIT;
