BEGIN;

-- Corrective audit on Round 1 (Agenda CMO auto-publish worker), applied
-- as a new migration on top of 20260822_create_scheduled_post_events.sql
-- rather than editing that file (see the sibling attempt_count fix
-- migration's own comment for why).
--
-- The original design checked scheduled_post_id and tenant_id via two
-- INDEPENDENT single-column foreign keys -- each individually valid
-- (scheduled_post_id references a real studio_scheduled_posts row;
-- tenant_id references a real tenants row), but nothing tied them
-- together, so an event row could reference tenant A's schedule while
-- carrying tenant B's tenant_id. Given every read/write in this app is
-- expected to filter by tenant_id (src/lib/owner-scope.ts's whole
-- pattern), a mismatched row like that would silently leak or hide
-- audit data across tenants depending on which column a given query
-- trusted. Enforced at the database level now, not just application
-- validation, per the explicit "ห้ามใช้ application validation อย่างเดียว"
-- instruction.
--
-- A composite foreign key needs a matching UNIQUE (or PK) constraint on
-- the referenced columns -- id alone is already the primary key (so
-- already unique on its own), and adding (id, tenant_id) as an
-- additional unique constraint is a standard, safe way to give a
-- composite FK something to point at without weakening id's own
-- uniqueness in any way.
ALTER TABLE studio_scheduled_posts
  ADD CONSTRAINT studio_scheduled_posts_id_tenant_id_unique
  UNIQUE (id, tenant_id);

-- The old single-column scheduled_post_id FK is dropped: the new
-- composite FK below is strictly stronger (any row that satisfies it
-- also, by definition, has a scheduled_post_id that exists in
-- studio_scheduled_posts), so keeping both would just be a second,
-- redundant constraint check and a second redundant index with zero
-- additional integrity guarantee.
--
-- The single-column tenant_id -> tenants(id) FK is deliberately KEPT,
-- even though it's also transitively implied by the new composite FK
-- (a row satisfying it necessarily has a tenant_id that exists in
-- tenants, since studio_scheduled_posts.tenant_id is itself FK-
-- constrained to tenants). Kept for two concrete reasons: (1) it matches
-- this schema's own established convention -- every other tenant-scoped
-- table in this database (post_groups, publishing_jobs, studio_assets,
-- social_accounts, ...) has a DIRECT tenant_id -> tenants FK, not a
-- transitive one, and a table without one would be the odd one out; (2)
-- it keeps "delete a tenant -> its scheduled_post_events rows are gone"
-- a direct, one-hop CASCADE rather than relying entirely on a two-hop
-- chain through studio_scheduled_posts, which is simpler to reason
-- about and audit later.
ALTER TABLE scheduled_post_events
  DROP CONSTRAINT scheduled_post_events_scheduled_post_id_fkey;

ALTER TABLE scheduled_post_events
  ADD CONSTRAINT scheduled_post_events_scheduled_post_tenant_fkey
  FOREIGN KEY (scheduled_post_id, tenant_id)
  REFERENCES studio_scheduled_posts (id, tenant_id)
  ON DELETE CASCADE;

COMMENT ON CONSTRAINT scheduled_post_events_scheduled_post_tenant_fkey
  ON scheduled_post_events IS
  'Composite FK guaranteeing scheduled_post_id + tenant_id together match a real studio_scheduled_posts row -- prevents an event from referencing one tenant''s schedule while carrying another tenant''s tenant_id. Supersedes the old single-column scheduled_post_id FK (dropped by this same migration); the direct tenant_id -> tenants(id) FK is kept separately for schema-convention consistency (see 20260822_fix_scheduled_post_events_composite_tenant_fk.sql).';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE scheduled_post_events
--   DROP CONSTRAINT scheduled_post_events_scheduled_post_tenant_fkey;
-- ALTER TABLE scheduled_post_events
--   ADD CONSTRAINT scheduled_post_events_scheduled_post_id_fkey
--   FOREIGN KEY (scheduled_post_id) REFERENCES studio_scheduled_posts(id)
--   ON DELETE CASCADE;
-- ALTER TABLE studio_scheduled_posts
--   DROP CONSTRAINT studio_scheduled_posts_id_tenant_id_unique;
-- COMMIT;
--
-- Restores the exact pre-migration constraint set. Safe at any point --
-- no worker exists yet to have relied on the composite FK's stronger
-- guarantee for real data.
