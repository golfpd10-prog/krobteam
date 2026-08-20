BEGIN;

-- Agenda CMO auto-publish worker, Round 3 corrective audit (2026-08-24),
-- item 1 & 2. Closes a real duplicate-post risk found in Round 3's first
-- pass: attemptChannelPublish() incremented attempt_count and set
-- status='retrying' as ONE atomic claim, then called the provider. If
-- the PROCESS ITSELF crashes anywhere between that claim and the outcome
-- UPDATE (no catch block runs -- the process is gone), the job is stuck
-- at 'retrying' with no way to tell "never actually called the provider"
-- apart from "provider was called, outcome unknown". The stale-claim
-- sweep reverted BOTH cases identically to status='failed', which meant
-- a job whose provider call may have already succeeded could become
-- eligible for automatic retry again -- a real risk of posting the same
-- content twice on the real platform.
--
-- provider_call_started_at: a durable marker written in the SAME atomic
-- statement as the attempt_count increment, immediately before the
-- provider is actually called. NULL means "claimed, but the provider was
-- never actually contacted for this attempt" -- safe to simply retry.
-- NOT NULL with no resolved outcome means "the provider call may have
-- reached Meta, we cannot confirm either way" -- the stale-claim sweep
-- now branches on this column: NULL -> revert to 'failed' (immediately
-- retry-eligible, no data lost since nothing was attempted); NOT NULL ->
-- 'needs_review', never auto-retried, full stop. Cleared back to NULL as
-- soon as a real outcome (posted/needs_review/failed) is recorded.
--
-- retry_disposition: replaces the first pass's "attempt_count =
-- GREATEST(attempt_count, 3)" trick, which was flagged correctly as
-- faking the attempt count for audit purposes. attempt_count now means
-- ONLY the number of real provider attempts that occurred -- a permanent
-- failure on the very first attempt now correctly stores attempt_count=1.
-- Retry eligibility is a separate, explicit condition:
-- status='failed' AND retry_disposition='retriable' AND attempt_count<3
-- AND (next_retry_at IS NULL OR next_retry_at<=NOW()). A permanent or
-- ambiguous-turned-needs_review outcome is structurally excluded by
-- retry_disposition alone, never by a fabricated number.
--
-- Both nullable/additive -- no existing row can hold either (Round 3's
-- worker code was never deployed), so this is safe. NULL retry_disposition
-- is the normal value for any non-'failed' status (pending/retrying/
-- posted/needs_review); only ever set at the moment a job resolves to
-- 'failed'.
ALTER TABLE publishing_jobs
  ADD COLUMN IF NOT EXISTS provider_call_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retry_disposition TEXT
    CONSTRAINT publishing_jobs_retry_disposition_check
    CHECK (retry_disposition IS NULL OR retry_disposition IN ('retriable', 'permanent', 'ambiguous'));

-- Supports the retry sweep's real eligibility predicate (status='failed'
-- AND retry_disposition='retriable' AND attempt_count<3 AND
-- next_retry_at<=NOW()) and the stale-claim sweep's branch on
-- provider_call_started_at.
CREATE INDEX IF NOT EXISTS publishing_jobs_retry_eligibility_idx
  ON publishing_jobs(status, retry_disposition, attempt_count, next_retry_at);

CREATE INDEX IF NOT EXISTS publishing_jobs_provider_call_started_at_idx
  ON publishing_jobs(status, provider_call_started_at);

COMMENT ON COLUMN publishing_jobs.provider_call_started_at IS
  'Agenda CMO auto-publish worker, Round 3 corrective audit (2026-08-24): durable marker written immediately before the provider is actually called (same atomic statement as the attempt_count increment). NULL once a real outcome is recorded, or if the provider was never actually contacted for the current claim. A stale ''retrying'' job found with this set is recovered to needs_review, never auto-retried -- see agenda-cmo-schedule-runner.ts''s recoverStaleJobClaims().';
COMMENT ON COLUMN publishing_jobs.retry_disposition IS
  'Agenda CMO auto-publish worker, Round 3 corrective audit (2026-08-24): the classification (retriable/permanent/ambiguous) of the most recent failure, set only when status=''failed''. The retry sweep''s eligibility predicate requires retry_disposition=''retriable'' explicitly -- attempt_count is never fabricated to exclude a permanent/ambiguous outcome from retry.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-24 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP INDEX IF EXISTS publishing_jobs_retry_eligibility_idx;
-- DROP INDEX IF EXISTS publishing_jobs_provider_call_started_at_idx;
-- ALTER TABLE publishing_jobs
--   DROP COLUMN IF EXISTS provider_call_started_at,
--   DROP COLUMN IF EXISTS retry_disposition;
-- COMMIT;
--
-- Safe at any point before Round 3's worker code is live and has written
-- real data into these columns -- nothing else references them (no FK,
-- no other table).
