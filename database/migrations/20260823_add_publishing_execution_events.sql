BEGIN;

-- Agenda CMO auto-publish worker, Round 3 (2026-08-23). Round 1 had
-- speculatively reserved 4 event_type values for this exact purpose
-- (publish_attempt, job_posted, job_needs_review, job_failed) before any
-- worker code existed to define their exact shape. This round's explicit
-- instructions specify a different, more complete set of 8 names
-- covering the whole per-run lifecycle (a start marker, one event per
-- channel outcome including a dedicated retry-scheduled event, and two
-- distinct run-level completion markers) -- using the Owner's exact
-- requested names rather than the earlier placeholders. The 4 unused
-- Round-1 placeholder values are left in the CHECK (removing a value
-- that's merely unused, not incorrect, isn't required and risks a future
-- collision with whatever DOES end up wanting that exact name) --
-- flagged here, not silently dropped.
--
-- 'claim_recovered' (Round 2) already covers this round's stale-claim
-- recovery event -- not re-added.
--
-- Same additive drop+recreate-under-the-same-name pattern used for every
-- CHECK widening this session. No existing row can hold any of these 8
-- values (no worker code has ever run against scheduled_post_events --
-- the table itself is still schema-only, never applied to Production),
-- so this is safe.
ALTER TABLE scheduled_post_events
  DROP CONSTRAINT scheduled_post_events_event_type_check;

ALTER TABLE scheduled_post_events
  ADD CONSTRAINT scheduled_post_events_event_type_check
  CHECK (event_type IN (
    'claimed', 'blocked', 'publish_attempt', 'job_posted', 'job_needs_review',
    'job_failed', 'retried_auto', 'retried_manual', 'cancelled', 'manual_action',
    'claim_recovered',
    'publishing_started', 'channel_attempted', 'channel_published',
    'channel_retry_scheduled', 'channel_failed', 'channel_needs_review',
    'publishing_completed', 'publishing_partially_failed'
  ));

COMMENT ON TABLE scheduled_post_events IS
  'Append-only audit trail for the Agenda CMO auto-publish worker (Round 1-3, 2026-08-22/23). detail is a JSONB blob deliberately scoped to non-secret diagnostic fields only -- never caption, media_url, access tokens, or any other customer content (see each event''s own call site for exactly what it carries).';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-23 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE scheduled_post_events DROP CONSTRAINT scheduled_post_events_event_type_check;
-- ALTER TABLE scheduled_post_events
--   ADD CONSTRAINT scheduled_post_events_event_type_check
--   CHECK (event_type IN (
--     'claimed', 'blocked', 'publish_attempt', 'job_posted', 'job_needs_review',
--     'job_failed', 'retried_auto', 'retried_manual', 'cancelled', 'manual_action',
--     'claim_recovered'
--   ));
-- COMMIT;
--
-- Only safe to roll back while no row holds any of the 8 new values --
-- true throughout Round 3 (never deployed), same caveat every prior
-- CHECK-widening migration this session has documented for itself.
