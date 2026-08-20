BEGIN;

-- Agenda CMO auto-publish worker, Round 4 corrective audit (2026-08-26):
-- one new event_type, 'consent_mismatch', logged whenever the worker
-- recomputes a row's consent fingerprint (or checks its consent version
-- against the currently-supported set) immediately before it would claim
-- or execute the row, and the check fails -- see
-- agenda-cmo-worker.ts's claimDueSchedules and
-- agenda-cmo-schedule-runner.ts's executeClaimedSchedule.
--
-- detail carries only a categorical reason
-- ('fingerprint_mismatch' | 'unsupported_consent_version' |
-- 'cross_tenant_account') and non-secret identifiers -- never which field
-- changed, never old/new values, never caption, media_url, or any
-- token/credential (the same discipline every other event_type in this
-- table already follows). The row is set to status='blocked' in the same
-- transaction as this event -- never auto-corrected, never silently
-- reclaimed.
--
-- Same additive drop+recreate-under-the-same-name pattern used for every
-- CHECK widening this session. No existing row can hold this value (no
-- code has ever run against scheduled_post_events for consent-mismatch
-- detection -- this table is still schema-only, never applied to
-- Production), so this is safe.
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
    'publishing_completed', 'publishing_partially_failed',
    'consent_granted', 'consent_revoked', 'legacy_reconfirmed',
    'consent_mismatch'
  ));

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-26 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE scheduled_post_events DROP CONSTRAINT scheduled_post_events_event_type_check;
-- ALTER TABLE scheduled_post_events
--   ADD CONSTRAINT scheduled_post_events_event_type_check
--   CHECK (event_type IN (
--     'claimed', 'blocked', 'publish_attempt', 'job_posted', 'job_needs_review',
--     'job_failed', 'retried_auto', 'retried_manual', 'cancelled', 'manual_action',
--     'claim_recovered',
--     'publishing_started', 'channel_attempted', 'channel_published',
--     'channel_retry_scheduled', 'channel_failed', 'channel_needs_review',
--     'publishing_completed', 'publishing_partially_failed',
--     'consent_granted', 'consent_revoked', 'legacy_reconfirmed'
--   ));
-- COMMIT;
--
-- Only safe to roll back while no row holds the new value -- true
-- throughout this corrective audit (never deployed), same caveat every
-- prior CHECK-widening migration this session has documented for itself.
