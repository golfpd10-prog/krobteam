BEGIN;

-- Tracks which of the 4 shipping/document types (see DOC_TYPES in
-- MarketplaceOrdersTab.tsx) have been issued for an order -- Owner's
-- KrobMarketplace mockup reference (2026-08-05), TikTok/Lazada-style
-- per-order document row. No document-generation logic exists yet (see
-- src/lib/pdf/ -- @react-pdf/renderer/bwip-js/qrcode are installed but
-- unused, per MarketplaceShippingTab.tsx's note); this column exists so
-- the UI has real state to render against, issuance stays a UI stub until
-- that generation code is built.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS docs_issued TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE orders
  ADD CONSTRAINT orders_docs_issued_check
  CHECK (docs_issued <@ ARRAY['label', 'picking', 'delivery', 'receipt']);

COMMENT ON COLUMN orders.docs_issued IS
  'Subset of label/picking/delivery/receipt already issued for this order. No writer exists yet (document generation is unimplemented) -- always empty until that ships.';

COMMIT;
