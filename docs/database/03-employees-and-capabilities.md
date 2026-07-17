# Database: Employees & Capabilities

Status: `managers` **Implemented**; `employees`/`employee_capabilities` **Designed**. Business definition: [product-bible/06-employee-definitions.md](../product-bible/06-employee-definitions.md), [07-capability-definitions.md](../product-bible/07-capability-definitions.md).

## `managers` (Implemented today)

```sql
managers (
  id, tenant_id, name, role, status ∈ {active, inactive},
  created_at, updated_at,
  UNIQUE (tenant_id, name)
)
```

Seeded roster (`scripts/sql/2026-07-14-seed-goblin-managers.sql`): North (Development Manager), Tiger (Revenue Manager), Khaohom (Growth Manager), May (Accounting Manager), against the `goblin_demo` tenant.

## Target schema: generalize to `employees`

```sql
CREATE TABLE employees (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  team_id BIGINT REFERENCES teams(id),
  name TEXT NOT NULL,
  employee_role TEXT NOT NULL CHECK (employee_role IN ('secretary', 'manager', 'worker')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE employee_capabilities (
  id BIGSERIAL PRIMARY KEY,
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  capability_key TEXT NOT NULL,       -- e.g. 'semantic_search', 'draft_blog_post'
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, capability_key)
);
```

## ER relationship

```
tenants (1) ──< teams (1) ──< employees (1) ──< employee_capabilities
                                    ▲
                          tasks.manager_id / (future) tasks.assignee_id
```

## Why `employees` generalizes `managers`, rather than adding a parallel `workers` table

A Worker and a Manager differ only in `employee_role` and what they're permitted to do (via Capabilities) — they are the same kind of row otherwise (name, team, status). A parallel `workers` table would duplicate every future Employee-level feature (memory, capability grants, provider binding) across two tables. See [product-bible/10-database-principles.md](../product-bible/10-database-principles.md) rule 6 (reuse before creating).

## Migration path

`managers` is not dropped in Foundation v1. When `employees` is introduced: (1) create `employees`/`employee_capabilities`, (2) backfill one `employees` row per existing `managers` row (`employee_role = 'manager'`), (3) update `tasks.manager_id` — or add `tasks.employee_id` alongside it during a transition window — only once the Worker role is actually being built, not speculatively.

## `capability_key` is `TEXT`, not an enum

Matches [ADR-003](../adr/ADR-003-capability-layer.md): adding a Capability must be a data change (`INSERT`), never a schema change (`ALTER TYPE`).
