# Database Design v2 — Overview

This is a **design document, not a migration**. No table in this document exists until a corresponding hand-written SQL file is added under `scripts/sql/` per [product-bible/10-database-principles.md](../product-bible/10-database-principles.md). Tables marked "Implemented" already exist; tables marked "Designed" do not.

## Provenance note

Columns for `tenants`, `sessions`, `message_logs`, `message_summary`, `session_summary` are **inferred from route-handler usage** (`src/app/api/**/route.ts`, `src/lib/semantic-search.ts`) — there is no committed schema file for them (only `managers`/`tasks` have one, at `scripts/sql/2026-07-14-tasks-and-managers.sql`). Treat inferred columns as "known to exist, full column list not authoritative" until confirmed against the live database. This document does not guess at columns beyond what code demonstrably reads/writes.

## The target hierarchy

```
Organization (tenants)                                    [Implemented]
  └── Department                                          [Designed]
        └── Team                                          [Designed]
              └── Employee (managers today; +workers)     [Partially implemented]
                    ├── Employee Capability                [Designed]
                    └── Employee Memory                     [Designed]
  └── Knowledge Base                                       [Implemented]
        └── Document → Chunk (+ embedding)                 [Implemented]
  └── Task                                                 [Implemented, MVP-shape]
  └── Company Memory                                       [Designed]
  └── Provider Configuration                               [Designed]
```

## Chapter index

| Doc | Covers |
|---|---|
| [01-organization-and-tenancy.md](01-organization-and-tenancy.md) | `tenants`, tenant boundary rule |
| [02-departments-and-teams.md](02-departments-and-teams.md) | `departments`, `teams` (designed) |
| [03-employees-and-capabilities.md](03-employees-and-capabilities.md) | `managers` (implemented), `employees`, `employee_capabilities` (designed) |
| [04-tasks-and-workflows.md](04-tasks-and-workflows.md) | `tasks` (implemented), workflow-state mapping |
| [05-knowledge-and-rag.md](05-knowledge-and-rag.md) | `knowledge_bases`, `knowledge_documents`, `knowledge_chunks`, search-scoring tables |
| [06-memory.md](06-memory.md) | `company_memory`, `employee_memory` (designed), `message_summary`/`session_summary` (implemented) |
| [07-provider-configuration.md](07-provider-configuration.md) | `provider_config` (designed) |
| [08-naming-conventions.md](08-naming-conventions.md) | Table/column naming rules |

## Why every table carries `tenant_id`

Every table under an Organization must be filterable to exactly one tenant with a single indexed predicate — this is the entire tenant-isolation strategy (see [product-bible/10-database-principles.md](../product-bible/10-database-principles.md)). No table in this design omits it.
