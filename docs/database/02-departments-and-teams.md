# Database: Departments & Teams

Status: **Designed, not implemented**. Business definition: [product-bible/04-department-structure.md](../product-bible/04-department-structure.md), [05-team-structure.md](../product-bible/05-team-structure.md).

## Why these don't exist as tables yet

Today, "Department" is collapsed into `managers.role` (a free-text string like `"Development Manager"`). This is sufficient while there is exactly one Manager per Department and no Teams. It stops being sufficient the moment a Department needs more than one Employee — which is why this design exists now, ahead of that need, without being built prematurely.

## Designed schema

```sql
CREATE TABLE departments (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,               -- e.g. 'Marketing', 'Accounting'
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE teams (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id),
  department_id BIGINT NOT NULL REFERENCES departments(id),
  name TEXT NOT NULL,                -- e.g. 'Core Team', 'Paid Ads Specialist'
  kind TEXT NOT NULL CHECK (kind IN ('core', 'specialist')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (department_id, name)
);
```

## ER relationship

```
tenants (1) ──< departments (1) ──< teams
```

## Why `kind` is a two-value CHECK, not a free-text field

Core vs. Specialist is a fixed structural distinction the product logic depends on (every Department has exactly one `core` Team — see [ADR-008](../adr/ADR-008-core-team-vs-specialist-team.md)), unlike `departments.name`, which is open-ended business data. Constrain what the system relies on; leave open what's just labeling.

## Migration path from today's `managers.role`

When this table is introduced, each distinct `managers.role` value ("Development Manager" → Department "Development") becomes one `departments` row, and each `managers` row gets a `department_id`. This is additive (new columns/tables), not destructive to `managers`/`tasks` — see [03-employees-and-capabilities.md](03-employees-and-capabilities.md) for how `managers` evolves.
