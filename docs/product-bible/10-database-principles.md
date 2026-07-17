# 10 — Database Principles

Full schema design lives in [`docs/database/`](../database/00-overview.md). This chapter is the business-level rules that schema must obey, permanently.

## Non-negotiable rules

1. **Every table that stores Organization-owned data carries `tenant_id`.** No exceptions, no "global" tables that quietly leak across Organizations.
2. **Access goes through `src/lib/db.ts` only.** One pool, one place to add tenant-scoping middleware later.
3. **No migration tooling.** Schema changes are hand-written, reviewed SQL files under `scripts/sql/`, applied manually, named `YYYY-MM-DD-description.sql`. This is a deliberate MVP-first choice (see [Company Philosophy](02-company-philosophy.md)) — introducing a migration framework is a future decision, not a Foundation v1 requirement.
4. **Seed data is additive and idempotent** (`ON CONFLICT ... DO UPDATE`), never destructive. See `scripts/sql/2026-07-14-seed-goblin-managers.sql` for the pattern to follow.
5. **Adding a Department, Employee, or Capability is a data change, not a schema change.** If it requires `ALTER TABLE`, the schema modeled the concept wrong.
6. **`snake_case` for every table and column.** See [Naming Conventions](13-naming-conventions.md).

## Why hand-written SQL, not an ORM/migration framework

Revenue First and MVP First: the team is small, the schema is still stabilizing, and a migration framework adds process overhead before there's a second engineer who needs the coordination it buys. Revisit only when a second contributor is regularly colliding on schema changes — track that trigger in [Future Roadmap](18-future-roadmap.md), don't pre-solve it now.
