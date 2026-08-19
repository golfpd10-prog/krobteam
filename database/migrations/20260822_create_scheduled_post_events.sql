BEGIN;

-- Agenda CMO auto-publish worker, Round 1 (schema only). Audit log for
-- the worker -- no equivalent table exists anywhere in this app's own
-- domain today (confirmed during the 2026-08-21 survey; error_logs in
-- this shared Postgres instance is n8n's own workflow-error table, a
-- different owner/purpose). event_type's allowed values are constrained
-- to the set the Owner explicitly confirmed must be covered (2026-08-22):
-- claim, publish attempt, retry (auto and manual, distinguished), blocked
-- (with reason captured in `detail`), cancel, and manual action.
CREATE TABLE IF NOT EXISTS scheduled_post_events (
  id BIGSERIAL PRIMARY KEY,
  scheduled_post_id BIGINT NOT NULL
    REFERENCES studio_scheduled_posts(id) ON DELETE CASCADE,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL
    CONSTRAINT scheduled_post_events_event_type_check
    CHECK (event_type IN (
      'claimed',
      'blocked',
      'publish_attempt',
      'job_posted',
      'job_needs_review',
      'job_failed',
      'retried_auto',
      'retried_manual',
      'cancelled',
      'manual_action'
    )),
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS scheduled_post_events_scheduled_post_id_idx
  ON scheduled_post_events(scheduled_post_id);
CREATE INDEX IF NOT EXISTS scheduled_post_events_tenant_id_created_at_idx
  ON scheduled_post_events(tenant_id, created_at DESC);

COMMENT ON TABLE scheduled_post_events IS
  'Audit trail for the Agenda CMO auto-publish worker -- one row per meaningful transition (claim, attempt, retry, block, cancel, manual action). Purely additive/new; no existing code reads or writes this table. See docs/architecture/agenda-cmo-auto-publish-worker-plan.md §9/§12.';
COMMENT ON COLUMN scheduled_post_events.detail IS
  'Free-form context for the event -- e.g. which channel, which error, which Owner action -- schema intentionally left as JSONB rather than more columns, since the shape genuinely differs per event_type and this table has no other consumer yet to lock a stricter shape against.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- DROP TABLE IF EXISTS scheduled_post_events;
--
-- Safe at any point: no other table gets a new FK pointing at this one,
-- and no code in this Round 1 commit writes to it (the worker that would
-- populate it doesn't exist yet).
