# Runbook: Database Migration

Cross-reference: [product-bible/10-database-principles.md](../product-bible/10-database-principles.md) — no migration tooling is used; this runbook is the manual process that replaces it.

## Important context: shared database

`n8n-postgres` (database `n8n`) is shared between this application and n8n itself. **Any migration must confirm it does not collide with n8n's own tables/naming**, and must never assume exclusive ownership of the database.

## Steps to add a new table (e.g. from a Foundation-designed schema in `docs/database/`)

1. Write a new file: `scripts/sql/YYYY-MM-DD-description.sql`, following the naming/constraint conventions in [docs/database/08-naming-conventions.md](../database/08-naming-conventions.md).
2. Review against the design doc it implements (e.g. `docs/database/02-departments-and-teams.md`) — the SQL should match the designed schema exactly, or the design doc should be updated first if reality requires a deviation (never let code and docs silently diverge).
3. Test the SQL against a non-production copy of the database first.
4. Apply manually against production only with the same approval required for [Deployment](deployment.md) (CEO approval for production changes, per North Rules).
5. Update the corresponding `docs/database/*.md` file's status from "Designed" to "Implemented" in the same change.

## Steps for seed data

Follow the additive/idempotent pattern in `scripts/sql/2026-07-14-seed-goblin-managers.sql` (`ON CONFLICT ... DO UPDATE`) — never `DELETE` or `TRUNCATE` as part of a seed script.

## Rollback

Hand-write a corresponding down-script (`DROP TABLE`/`ALTER TABLE ... DROP COLUMN`) at migration-authoring time, not improvised after the fact during an incident.
