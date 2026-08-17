BEGIN;

-- Lets the Studio wizard's catalog picker (POST /api/app/studio/products/
-- link) do an atomic upsert -- selecting the same real Commerce product
-- twice reuses one studio_products row instead of creating duplicates.
-- Partial (source = 'marketplace' only) since 'manual' rows have no
-- source_ref_id and shouldn't be deduplicated by it.
CREATE UNIQUE INDEX IF NOT EXISTS studio_products_tenant_source_ref_idx
  ON studio_products (tenant_id, source_ref_id)
  WHERE source = 'marketplace';

COMMENT ON INDEX studio_products_tenant_source_ref_idx IS
  'One studio_products row per (tenant, real product) link -- see /api/app/studio/products/link''s ON CONFLICT upsert.';

COMMIT;
