# Architecture: Organization Model

Business definition: [product-bible/03-organization-structure.md](../product-bible/03-organization-structure.md). This document covers how the hierarchy is actually enforced at runtime.

## Runtime shape

```
tenants (Organization)
  1 ──< departments        [designed, not yet a table — see docs/database/02-departments-and-teams.md]
          1 ──< teams      [designed, not yet a table]
                  1 ──< employees   [today: managers table only]
```

## Tenant boundary enforcement

Every query that touches Organization-owned data must filter by `tenant_id`. Today this is enforced by convention (every route handler that reads `managers`/`tasks`/`knowledge_bases`/etc. includes a `tenant_id` predicate) rather than by a database-level policy (no Postgres RLS in use). Foundation v1 does not introduce RLS — that is a future hardening step, tracked as a risk in [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md), not a Foundation v1 requirement (avoid over-engineering before there's a second Organization actually at risk).

## Resolution order for a request

1. Request arrives scoped to one `tenant_id` (resolved from session/auth — see [api/01-authentication-and-tenant-boundaries.md](../api/01-authentication-and-tenant-boundaries.md)).
2. Department is resolved either explicitly (UI picks one) or via the [Department Router](department-router.md) (Secretary Mali picks one from natural language).
3. Team is a display/routing hint only — it does not gate access.
4. Employee (Manager today; Manager+Worker in the target model) is the unit that actually executes.

## Why Department/Team are not tables yet

MVP First: the current product only needs Managers-per-tenant, which the existing `managers` table already models (a Manager *is* effectively "Department + Employee" collapsed into one row via its `role` string, e.g. "Development Manager"). Splitting this into `departments` + `employees` tables is designed in [docs/database/02-departments-and-teams.md](../database/02-departments-and-teams.md) and should happen when the first Worker Employee or the first Team is actually built — not speculatively now.
