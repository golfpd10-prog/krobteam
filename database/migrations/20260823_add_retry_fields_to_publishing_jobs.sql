BEGIN;

-- Agenda CMO auto-publish worker, Round 3 (2026-08-23). publishing_jobs
-- has never needed per-job retry bookkeeping before -- the existing
-- manual-only retry endpoint (publishing/jobs/[id]/retry/route.ts) just
-- flips status failed<->retrying<->posted with no cap and no scheduling,
-- since a human clicking a button is inherently rate-limited. The
-- worker's own capped (max 3), backed-off auto-retry sweep needs both:
--
-- attempt_count: how many times a channel has actually been attempted
-- (first attempt included) -- gates the 3-attempt cap. Starts at 0, same
-- non-negative-by-construction reasoning as
-- studio_scheduled_posts.attempt_count (20260822_fix_attempt_count_
-- nonnegative_check.sql) -- reuses that same CHECK pattern here.
--
-- next_retry_at: when a retriable failure becomes eligible for its next
-- attempt (exponential backoff + jitter, see agenda-cmo-publish-
-- execution.ts). NULL means "not waiting on a backoff" (never attempted
-- yet, or currently mid-attempt, or in a terminal state) -- the retry
-- sweep's claim query is WHERE status='failed' AND attempt_count < 3 AND
-- (next_retry_at IS NULL OR next_retry_at <= NOW()).
--
-- Both nullable/safely-defaulted and additive -- every existing row (all
-- 12, all 'posted', confirmed via a read-only query before this was
-- written) is unaffected; no existing code reads or writes either
-- column, so this ships with zero behavior change until Round 3's worker
-- code (not yet deployed) starts using them.
ALTER TABLE publishing_jobs
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0
    CONSTRAINT publishing_jobs_attempt_count_nonnegative_check CHECK (attempt_count >= 0),
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  -- When this job entered its current 'retrying' claim (the atomic
  -- in-flight state both a first attempt and a retry attempt use --
  -- see agenda-cmo-publish-execution.ts). Needed so a job stuck at
  -- 'retrying' by a process crash between claim and outcome-recording
  -- can be found by a stale-claim sweep at all -- publishing_jobs had no
  -- timestamp of any kind marking "when did this row last change state"
  -- before this column. NULL whenever status != 'retrying'.
  ADD COLUMN IF NOT EXISTS retry_claimed_at TIMESTAMPTZ;

-- Supports the retry sweep's claim query (WHERE status = 'failed' AND
-- attempt_count < 3 AND next_retry_at <= NOW()) without a full table
-- scan once there are many historical failed jobs.
CREATE INDEX IF NOT EXISTS publishing_jobs_status_next_retry_at_idx
  ON publishing_jobs(status, next_retry_at);

-- Supports the stale-'retrying'-job recovery sweep (WHERE status =
-- 'retrying' AND retry_claimed_at < NOW() - threshold).
CREATE INDEX IF NOT EXISTS publishing_jobs_status_retry_claimed_at_idx
  ON publishing_jobs(status, retry_claimed_at);

COMMENT ON COLUMN publishing_jobs.attempt_count IS
  'Agenda CMO auto-publish worker, Round 3 (2026-08-23): number of publish attempts made for this channel job (first attempt included). Auto-retry sweep stops once this reaches 3 (AUTO_RETRY_MAX_ATTEMPTS, mirrors marketing-workflow-retry.ts). A CONFIRMED PERMANENT failure is deliberately set to attempt_count = 3 immediately (even though only 1 real attempt happened) specifically to exclude it from the retry sweep''s "attempt_count < 3" predicate without a second column -- see classifyPublishError''s own comment for why this is safe. Manual retry (the Owner clicking Retry) is not capped by this -- only the unattended sweep is.';
COMMENT ON COLUMN publishing_jobs.next_retry_at IS
  'Agenda CMO auto-publish worker, Round 3 (2026-08-23): earliest time this job becomes eligible for its next automatic retry attempt (exponential backoff + jitter). NULL when not waiting on a backoff (never attempted, mid-attempt, or terminal).';
COMMENT ON COLUMN publishing_jobs.retry_claimed_at IS
  'Agenda CMO auto-publish worker, Round 3 (2026-08-23): when this job entered its current in-flight ("retrying") claim. NULL whenever status != ''retrying''. Used only by the stale-claim recovery sweep.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-08-23 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- DROP INDEX IF EXISTS publishing_jobs_status_next_retry_at_idx;
-- DROP INDEX IF EXISTS publishing_jobs_status_retry_claimed_at_idx;
-- ALTER TABLE publishing_jobs
--   DROP COLUMN IF EXISTS attempt_count,
--   DROP COLUMN IF EXISTS next_retry_at,
--   DROP COLUMN IF EXISTS retry_claimed_at;
-- COMMIT;
--
-- Safe at any point before Round 3's worker code is live and has written
-- real attempt/backoff data into these columns -- nothing else
-- references them (no FK, no other table).
