BEGIN;

CREATE TABLE IF NOT EXISTS studio_characters (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  reference_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS studio_characters_tenant_id_idx ON studio_characters(tenant_id);

CREATE TABLE IF NOT EXISTS studio_products (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  reference_image_url TEXT,
  source VARCHAR(20) NOT NULL,
  source_ref_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT studio_products_source_check CHECK (source IN ('marketplace', 'manual'))
);
CREATE INDEX IF NOT EXISTS studio_products_tenant_id_idx ON studio_products(tenant_id);

CREATE TABLE IF NOT EXISTS studio_assets (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type VARCHAR(10) NOT NULL,
  file_url TEXT NOT NULL,
  source VARCHAR(10) NOT NULL,
  prompt_used TEXT,
  character_ref_id BIGINT REFERENCES studio_characters(id) ON DELETE SET NULL,
  product_ref_id BIGINT REFERENCES studio_products(id) ON DELETE SET NULL,
  created_by_session_id UUID REFERENCES sessions(session_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT studio_assets_type_check CHECK (type IN ('image', 'video')),
  CONSTRAINT studio_assets_source_check CHECK (source IN ('chat', 'upload'))
);
CREATE INDEX IF NOT EXISTS studio_assets_tenant_id_idx ON studio_assets(tenant_id);
CREATE INDEX IF NOT EXISTS studio_assets_character_ref_id_idx ON studio_assets(character_ref_id);
CREATE INDEX IF NOT EXISTS studio_assets_product_ref_id_idx ON studio_assets(product_ref_id);

COMMENT ON TABLE studio_characters IS
  'Owner-defined recurring characters (e.g. a mascot or spokesperson) that KrobStudio-generated images/videos can be asked to stay visually consistent with, via reference_image_url. Tenant-scoped, not tied to any single workflow.';
COMMENT ON TABLE studio_products IS
  'Owner-defined products KrobStudio can generate content around. source distinguishes a manual entry from one eventually linked to the Marketplace product catalog (products table) via source_ref_id -- no FK constraint yet since that catalog is not usable as a stable link target today (see 20260719_create_products.sql), and not every studio_products row will have a Marketplace counterpart.';
COMMENT ON TABLE studio_assets IS
  'Cross-workflow library of every image/video KrobStudio has generated for a tenant, independent of content_items (which is scoped to a single marketing_workflow). created_by_session_id optionally links back to the chat session (sessions.session_id, owned outside this repo''s migrations -- see 20260718_add_session_id_to_tasks.sql for the existing FK precedent) that produced it.';

COMMIT;
