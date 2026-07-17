# Database: Memory

Status: `sessions`/`message_logs`/`message_summary`/`session_summary` **Implemented**; `company_memory`/`employee_memory` **Designed**. Business definition: [product-bible/16-memory-architecture.md](../product-bible/16-memory-architecture.md).

## Implemented (Conversation & Customer Memory)

```
sessions (session_id, tenant_id, ...)
message_logs (session_id, tenant_id, user_message, ai_message, created_at, ...)
message_summary (tenant_id, ...)     -- feeds Customer Memory today
session_summary (tenant_id, ...)     -- feeds Customer Memory today
```

Columns beyond those actually read in `company-brain/chat/route.ts` and `customers/route.ts` are not confirmed here — see the provenance note in [00-overview.md](00-overview.md).

## Designed: Company Memory

```sql
CREATE TABLE company_memory (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  key TEXT NOT NULL,             -- e.g. 'brand_voice', 'never_quote_price_in_chat'
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, key)
);
```

## Designed: Employee Memory

```sql
CREATE TABLE employee_memory (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  task_id BIGINT REFERENCES tasks(id),
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX employee_memory_employee_id_idx ON employee_memory (employee_id, created_at DESC);
```

## ER relationship

```
tenants (1) ──< company_memory
tenants (1) ──< employees (1) ──< employee_memory >── tasks (nullable)
```

## Why Company Memory is a small key/value table, not chunked/embedded

It must be loaded in full into every Employee's context (always-relevant standing instructions), not retrieved via top-K search — see [architecture/company-memory.md](../architecture/company-memory.md) for why conflating it with Knowledge Base retrieval is a reliability risk (a rule that should never be missed cannot depend on ranking).

## Why Employee Memory links `task_id` (nullable)

Most entries come from the "Learns" stage after a completed Task ([product-bible/14-ai-employee-lifecycle.md](../product-bible/14-ai-employee-lifecycle.md)), but the column is nullable to allow future non-Task-derived memory (e.g. a direct Manager correction) without a schema change.

## Retrieval strategy (MVP)

Most-recent-N by `created_at`, no embedding/semantic search on Employee Memory initially — reuse the existing [semantic search](05-knowledge-and-rag.md) infrastructure later if volume ever justifies it, rather than building a parallel vector store now (avoid over-engineering).
