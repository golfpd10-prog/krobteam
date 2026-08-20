BEGIN;

-- Agenda CMO auto-publish worker, Round 4 corrective audit (2026-08-26):
-- Round 4 as shipped granted consent by writing a timestamp/actor/version
-- onto the row, but never bound that consent to WHICH facts the user
-- actually saw and agreed to. Nothing stopped the row's caption, asset,
-- channel, or time from drifting after consent was granted while the
-- worker kept treating auto_publish_authorized_at IS NOT NULL as still
-- valid -- a stale or tampered row could be auto-published with content
-- the user never actually confirmed.
--
-- auto_publish_consent_fingerprint is a SHA-256 hex digest computed once,
-- server-side, at the moment consent is granted (see
-- agenda-cmo-consent.ts's computeConsentFingerprint) over exactly the
-- fields that make the consented decision what it is: tenant_id,
-- scheduled_post_id, studio_asset_id, the normalized caption, platform,
-- social_account_id, scheduled_at in UTC, the display timezone, and the
-- consent copy version. The worker recomputes the SAME hash from the
-- row's CURRENT values immediately before it would ever call a Provider
-- (see agenda-cmo-worker.ts's claimDueSchedules and
-- agenda-cmo-schedule-runner.ts's executeClaimedSchedule) and compares --
-- any drift in any one of those fields since consent was granted changes
-- the hash and blocks the row rather than posting it. Never contains, and
-- is never computed over, an access token, signed URL, or any other
-- secret -- see the same function's own comment for the exact field list.
--
-- auto_publish_consent_timezone is the IANA timezone name (e.g.
-- "Asia/Bangkok") the client's own browser reported at the moment consent
-- was captured -- one of the fingerprint's own input fields (scheduled_at
-- alone, as a TIMESTAMPTZ, is an unambiguous instant, but does not by
-- itself record what wall-clock time and timezone label the user was
-- actually shown when they agreed to it). Purely descriptive/audit
-- alongside the fingerprint; never used as a security boundary on its
-- own.
--
-- Both columns are set only by grantAutoPublishConsent and cleared only
-- by revokeAutoPublishConsent, together with the three columns Round 4
-- already added -- the full set of five only ever means something as one
-- unit. Additive and nullable; no existing row is affected beyond gaining
-- two new NULL columns.
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS auto_publish_consent_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS auto_publish_consent_timezone TEXT;

COMMENT ON COLUMN studio_scheduled_posts.auto_publish_consent_fingerprint IS
  'Agenda CMO auto-publish worker, Round 4 corrective audit (2026-08-26): SHA-256 hex digest over the exact fields the user consented to (tenant, schedule id, asset, normalized caption, platform, account, scheduled_at UTC, timezone, consent version) -- see computeConsentFingerprint. The worker recomputes and compares this immediately before ever calling a Provider; any mismatch blocks the row instead of posting it. Never contains a token, signed URL, or secret.';
COMMENT ON COLUMN studio_scheduled_posts.auto_publish_consent_timezone IS
  'Agenda CMO auto-publish worker, Round 4 corrective audit (2026-08-26): IANA timezone name the client reported at the moment consent was captured -- one of the fingerprint''s own inputs, and the only fact needed (alongside scheduled_at, already a column) to reproduce the exact fingerprint input from the row''s current state.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-26 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE studio_scheduled_posts
--   DROP COLUMN IF EXISTS auto_publish_consent_fingerprint,
--   DROP COLUMN IF EXISTS auto_publish_consent_timezone;
-- COMMIT;
--
-- Safe at any point before this corrective audit's code is live and has
-- written real fingerprint data into these columns -- nothing else
-- references them, no FK involved.
