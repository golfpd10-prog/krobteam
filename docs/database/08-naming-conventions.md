# Database: Naming Conventions

Cross-reference: [product-bible/13-naming-conventions.md](../product-bible/13-naming-conventions.md) (business vocabulary). This document is code-level only.

## Tables

- `snake_case`, plural (`departments`, `employees`, `employee_capabilities`).
- Join/grant tables: `{owner}_{owned}` (`employee_capabilities`, not `capabilities_employees`).

## Columns

- `snake_case`.
- Foreign keys: `{singular_table}_id` (`tenant_id`, `department_id`, `employee_id`, `task_id`).
- Every Organization-scoped table's first non-PK column is `tenant_id` — a consistent read order across every table in this design.
- Timestamps: `created_at`, `updated_at` (both `TIMESTAMPTZ NOT NULL DEFAULT NOW()`), matching `managers`/`tasks` precedent.
- Status/enum-like fields: `TEXT NOT NULL CHECK (col IN (...))` for closed, product-fixed sets (e.g. `employee_role`, `teams.kind`); plain `TEXT` for open, growing catalogs (e.g. `capability_key`) — see [product-bible/10-database-principles.md](../product-bible/10-database-principles.md) rule 5.

## Constraints

- Natural uniqueness scoped to tenant: `UNIQUE (tenant_id, name)` pattern, matching `managers`' existing `UNIQUE (tenant_id, name)`.
- Every FK to a tenant-scoped table is accompanied by the referencing row also carrying its own `tenant_id` (denormalized for query simplicity and index locality) rather than requiring a join through the parent to establish tenant scope.

## SQL files

- Path: `scripts/sql/YYYY-MM-DD-description.sql`, one migration intent per file (matches `2026-07-14-tasks-and-managers.sql`).
- Seeds are separate files (`YYYY-MM-DD-seed-description.sql`), additive/idempotent (`ON CONFLICT ... DO UPDATE`), never destructive — matches `2026-07-14-seed-goblin-managers.sql`.
