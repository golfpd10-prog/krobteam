BEGIN;

-- Agenda CMO auto-publish worker, Round 4 (2026-08-25): Consent UI &
-- Legacy Reconfirmation. Three new event_type values, each covering a
-- distinct auditable fact required by this round's own instructions
-- ("ใครเป็นผู้ยืนยัน / ยืนยันเมื่อใด / ยืนยันรายการใด / ช่องทาง-บัญชีใด /
-- เวลาที่กำหนดโพสต์ / เป็นรายการใหม่หรือ legacy schedule / consent version"):
--
-- 'consent_granted': logged whenever auto_publish_authorized_at is set --
-- for a brand-new schedule (at creation) or a legacy schedule (via
-- reconfirmation). detail carries actorUserId, consentVersion, isLegacy,
-- socialAccountId, scheduledAt -- never caption, media_url, or any
-- token/secret.
--
-- 'consent_revoked': logged whenever an existing auto_publish_authorized_at
-- is cleared -- currently only by a significant caption edit (see
-- studio-schedule.ts's updateScheduledPost). detail carries actorUserId
-- and reason ('caption_changed') -- never the caption text itself, old or
-- new.
--
-- 'legacy_reconfirmed': logged ADDITIONALLY (alongside consent_granted,
-- not instead of it) only when the legacy_reconfirmed_at descriptive flag
-- is set by the legacy-reconfirmation screen specifically -- keeps "this
-- was legacy" independently auditable from "consent was granted", per
-- this round's explicit two-facts requirement.
--
-- Same additive drop+recreate-under-the-same-name pattern used for every
-- CHECK widening this session. No existing row can hold any of these 3
-- values (no code has ever run against scheduled_post_events for consent
-- -- the table itself is still schema-only, never applied to Production),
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
    'publishing_completed', 'publishing_partially_failed',
    'consent_granted', 'consent_revoked', 'legacy_reconfirmed'
  ));

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-25 -- NOT applied to Production by this commit):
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
--     'publishing_completed', 'publishing_partially_failed'
--   ));
-- COMMIT;
--
-- Only safe to roll back while no row holds any of the 3 new values --
-- true throughout Round 4 (never deployed), same caveat every prior
-- CHECK-widening migration this session has documented for itself.
