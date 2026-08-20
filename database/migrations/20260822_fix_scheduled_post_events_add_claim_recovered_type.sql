BEGIN;

-- Round 2 corrective audit (2026-08-22), item 4. The stale-claim
-- recovery function originally reused 'retried_auto' for its audit
-- event -- incorrect, since nothing about a channel's post attempt has
-- actually been retried at that point, only the claim itself is being
-- released back to the pool. 'retried_auto' is left in the CHECK
-- constraint's allowed set (it's still the correct value for its
-- original intended purpose -- a channel-level automatic retry, not yet
-- implemented) -- this migration only ADDS the one new value Round 2's
-- corrective code actually needs: 'claim_recovered', stale-claim
-- recovery's own event, replacing the 'retried_auto' misuse.
--
-- (This migration originally also added 'dry_run_evaluated' for
-- dry_run's preview logging. A second corrective pass on the same day
-- removed that entirely: dry_run must perform ZERO database writes, not
-- even an audit-log INSERT, so there is no longer any event_type it
-- needs to log at all -- see agenda-cmo-worker.ts's evaluateDryRun().
-- File renamed from *_add_recovery_and_dryrun_types.sql to
-- *_add_claim_recovered_type.sql to match.)
--
-- No existing row can currently hold 'claim_recovered' (Round 2's
-- worker code was never deployed), so widening is safe -- same
-- drop+recreate-under-the-same-name pattern already used repeatedly
-- this session for this exact table/column (the original event_type
-- CHECK, and the 'retrying'/'needs_review' publishing_jobs.status
-- widenings).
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
    'claim_recovered'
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
-- Only safe to roll back while no row holds 'claim_recovered' -- true
-- throughout Round 2 (never deployed), same caveat every prior
-- CHECK-widening migration this session has documented for itself.
