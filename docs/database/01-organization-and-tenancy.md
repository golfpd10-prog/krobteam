# Database: Organization & Tenancy

Status: **Implemented**. Business definition: [product-bible/03-organization-structure.md](../product-bible/03-organization-structure.md).

## `tenants` (= Organization)

Known columns (from `TenantRow` usage in `src/app/api/company-brain/chat/route.ts` and `src/app/api/tenants/route.ts`):

| Column | Notes |
|---|---|
| `id` | Internal numeric PK, referenced as `tenant_id` FK from every other table |
| `tenant_id` | Human/external-facing tenant key (e.g. `goblin_demo`) |
| `tenant_name` | Display name |
| `status` | Tenant lifecycle status |

Full column list is not authoritative from code alone — confirm against the live schema before altering this table.

## Why `id` (internal) and `tenant_id` (external key) are both present

Foreign keys elsewhere (`managers.tenant_id`, `tasks.tenant_id`) reference the numeric `id`. The string `tenant_id` (e.g. `goblin_demo`) is a stable external identifier used in seeds and lookups (`WHERE tenants.tenant_id = 'goblin_demo'`). Do not conflate the two in new tables — new Organization-scoped tables should reference `tenants.id` (matching `managers`/`tasks` precedent), not the string key.

## Tenant boundary rule

Every table introduced in this design (`departments`, `teams`, `employees`, `employee_capabilities`, `employee_memory`, `company_memory`, `provider_config`) carries a `tenant_id BIGINT NOT NULL REFERENCES tenants(id)` column, indexed, and every query against it filters by that column. This is the single mechanism that prevents cross-Organization data leakage — see [product-bible/10-database-principles.md](../product-bible/10-database-principles.md).

## What's deferred

Row-Level Security (Postgres `RLS`) would enforce this boundary at the database level instead of by application convention. Not adopted in Foundation v1 — tracked as a hardening risk in [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md), revisit once a second real Organization's data is actually at stake in a shared environment.
