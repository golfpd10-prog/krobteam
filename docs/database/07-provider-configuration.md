# Database: Provider Configuration

Status: **Designed, not implemented**. Business definition: [product-bible/08-provider-layer.md](../product-bible/08-provider-layer.md), [architecture/provider-router.md](../architecture/provider-router.md).

## Current state

Provider/model selection is environment-variable-based (`OPENAI_CHAT_MODEL`, hardcoded embedding model `text-embedding-3-small`), global across all Organizations. No table exists because no per-Organization override exists yet.

## Designed schema (introduce only when a per-Organization override is actually needed)

```sql
CREATE TABLE provider_config (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  capability_key TEXT NOT NULL,     -- matches employee_capabilities.capability_key
  provider TEXT NOT NULL DEFAULT 'openai',
  model TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, capability_key)
);
```

## ER relationship

```
tenants (1) ──< provider_config
```

Absence of a row for a given `(tenant_id, capability_key)` means "use the global default" — resolved by the [Provider Router](../architecture/provider-router.md), not by requiring every Organization to have an explicit row.

## Why this table is empty (not created) in Foundation v1

No Organization today needs a different provider/model than the global default. Creating this table now, unused, would violate MVP First for no benefit — it is designed here so that when the need appears (e.g. an Enterprise Organization bringing their own OpenAI key), the shape is already agreed and doesn't get invented ad hoc under deadline pressure.
