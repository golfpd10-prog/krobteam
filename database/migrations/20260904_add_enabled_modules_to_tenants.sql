BEGIN;

-- Per-tenant menu visibility for a new business line reusing this same
-- app/database (not the TikTok Shop seller product) -- Owner decision
-- 2026-09-04. NULL (the default, and every existing tenant's value)
-- means "no restriction, sees every sidebar item" -- unchanged behavior
-- for all current KrobTeam tenants. A non-null array is an explicit
-- allowlist of module ids (see MODULE_IDS in src/lib/module-access.ts,
-- the single source of truth for the id strings this column holds, same
-- pattern as plan-access.ts already is for tenants.plan).
--
-- TEXT[] chosen to match this table's own existing brand_keywords
-- TEXT[] column (2026-08-17) rather than introducing a new jsonb
-- convention on the same table for the same kind of "list of small
-- string tags" data.
--
-- No CHECK constraint on the array's contents: same reasoning as
-- system_settings.value's own migration comment -- validating "each
-- element is a known module id" belongs at the application layer
-- (module-access.ts), which can add a new id without a migration; a DB
-- constraint here would need a migration every time a new module is
-- introduced, defeating the whole point of this being an easily
-- extensible allowlist.
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS enabled_modules TEXT[] DEFAULT NULL;

COMMENT ON COLUMN tenants.enabled_modules IS
  'NULL = unrestricted, sees every sidebar item (default, and the value for every pre-existing tenant). Non-null = explicit allowlist of module ids from src/lib/module-access.ts. Enforced in both the sidebar (src/components/layout/OwnerSidebar.tsx) and server-side (src/proxy.ts) -- the sidebar alone is not a security boundary.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone, 2026-09-04 --
-- NOT applied to Production by this commit):
--
-- ALTER TABLE tenants DROP COLUMN IF EXISTS enabled_modules;
--
-- Safe at any point: the column is nullable with no dependent rows,
-- constraints, or indexes, and every existing tenant's value is NULL
-- (the column's only reader treats NULL as "show everything", so
-- dropping it back out is equivalent to every tenant already being
-- unrestricted).
