BEGIN;

-- Real print/document feature (2026-08-14) -- docs_issued (TEXT[],
-- 20260805_alter_orders_add_docs_issued.sql) is a bare per-type boolean
-- with nowhere to put the actual fetched file, so it can't back real
-- issuance. This column replaces its role for the doc types this pass
-- implements (label/receipt, fetched live from Lazada's
-- /order/document/get) -- docs_issued itself is left in place, unused by
-- the new code path, in case picking/delivery ever get a real source.
--
-- Shaped as Record<DocType, {url, issuedAt}> -- one entry per doc type
-- actually fetched, e.g. {"label": {"url": "/media/...", "issuedAt":
-- "2026-08-14T12:00:00Z"}}. Caching over fetch-on-demand-only: Lazada's
-- document content is static per order once shipped (a shipping label
-- doesn't change after the courier prints it), so there's no correctness
-- reason to re-call Lazada on every re-open, only cost/latency reasons
-- not to. The fetched HTML itself is saved to disk via saveMediaFile()
-- (same convention as product images) -- this column stores only the
-- resulting URL + timestamp, not the document content itself.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS issued_documents JSONB NOT NULL DEFAULT '{}';

COMMENT ON COLUMN orders.issued_documents IS
  'Record<DocType, {url, issuedAt}> for documents actually fetched from Lazada (see lazada-order-documents.ts) -- url points at the saved HTML file under /media/orders/<tenantId>/documents/, issuedAt is when it was first fetched. Presence of a key means issued; absence means not yet fetched. Supersedes docs_issued for label/receipt -- that column stays but is no longer read by the print UI.';

COMMIT;
