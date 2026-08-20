BEGIN;

-- Round 2 corrective audit (2026-08-22), item 4. The stale-claim
-- recovery function originally reused 'retried_auto' for its audit
-- event -- incorrect, since nothing about a channel's post attempt has
-- actually been retried at that point, only the claim itself is being
-- released back to the pool. 'retried_auto' is left in the CHECK
-- constraint's allowed set (it's still the correct value for its
-- original intended purpose -- a channel-level automatic retry, not yet
-- implemented) -- this migration only ADDS the two new values Round 2's
-- corrective code actually needs:
--   - 'claim_recovered': stale-claim recovery's own event, replacing the
--     'retried_auto' misuse.
--   - 'dry_run_evaluated': dry_run's read-only preview event (item 1),
--     which has no other event_type it could correctly reuse -- every
--     existing value implies either a real mutation or a real provider
--     attempt, neither of which dry_run performs.
-- No existing row can currently hold either new value (Round 2's worker
-- code was never deployed), so widening is safe -- same drop+recreate-
-- under-the-same-name pattern already used twice this session for this
-- exact table/column (the original event_type CHECK, and the 'retrying'/
-- 'needs_review' publishing_jobs.status widenings).
ALTER TABLE scheduled_post_events
  DROP CONSTRAINT scheduled_post_events_event_type_check;

ALTER TABLE scheduled_post_events
  ADD CONSTRAINT scheduled_post_events_event_type_check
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
    'manual_action',
    'claim_recovered',
    'dry_run_evaluated'
  ));

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-22 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE scheduled_post_events DROP CONSTRAINT scheduled_post_events_event_type_check;
-- ALTER TABLE scheduled_post_events
--   ADD CONSTRAINT scheduled_post_events_event_type_check
--   CHECK (event_type IN (
--     'claimed','blocked','publish_attempt','job_posted','job_needs_review',
--     'job_failed','retried_auto','retried_manual','cancelled','manual_action'
--   ));
-- COMMIT;
--
-- Only safe to roll back while no row holds 'claim_recovered' or
-- 'dry_run_evaluated' -- true throughout Round 2 (never deployed), same
-- caveat every prior CHECK-widening migration this session has
-- documented for itself.
