BEGIN;

-- TikTok Content Posting async processing (2026-09-03): TikTok's own
-- video processing/moderation after a successful chunked upload can take
-- anywhere from under a minute to (per TikTok's own docs) several hours
-- -- the publish flow no longer blocks the HTTP request waiting for it
-- (see publishing-job.ts's TikTok branch and the new
-- poll-tiktok-processing cron, which resolves this asynchronously
-- instead). 'processing' is the channel-level state for "chunk upload
-- confirmed, publish_id obtained, TikTok has not yet reported a terminal
-- outcome" -- distinct from 'pending' (never attempted) and 'retrying'
-- (a claim in flight for a synchronous provider call). Only ever set
-- for TikTok jobs; Facebook/Instagram remain fully synchronous and never
-- pass through this status.
--
-- Same additive drop+recreate-under-the-same-name pattern used for every
-- prior widening of this exact constraint this session (retrying,
-- needs_review). Verified via a real read-only query (2026-09-03) that
-- all 18 existing rows are 'posted' (12) or 'failed' (6) -- none can
-- currently hold 'processing', so this is safe.
ALTER TABLE publishing_jobs
  DROP CONSTRAINT publishing_jobs_status_check;

ALTER TABLE publishing_jobs
  ADD CONSTRAINT publishing_jobs_status_check
  CHECK (status = ANY (ARRAY[
    'pending'::text, 'retrying'::text, 'posted'::text, 'failed'::text,
    'needs_review'::text, 'processing'::text
  ]));

COMMENT ON COLUMN publishing_jobs.status IS
  'Per-channel publish status. processing (2026-09-03): TikTok-only -- chunk upload succeeded (facebook_post_id already holds the TikTok publish_id at this point) but TikTok has not yet reported a terminal outcome; poll-tiktok-processing-cron.sh resolves this to posted/failed, or to needs_review if TikTok never confirms within the 6h deadline.';

COMMIT;

-- Rollback (verified against an isolated schema-only clone of the real
-- database, 2026-09-03 -- NOT applied to Production by this commit):
--
-- BEGIN;
-- ALTER TABLE publishing_jobs DROP CONSTRAINT publishing_jobs_status_check;
-- ALTER TABLE publishing_jobs
--   ADD CONSTRAINT publishing_jobs_status_check
--   CHECK (status = ANY (ARRAY[
--     'pending'::text, 'retrying'::text, 'posted'::text, 'failed'::text,
--     'needs_review'::text
--   ]));
-- COMMIT;
--
-- Only safe to roll back while no row holds 'processing' -- true at
-- migration time (verified above); once the TikTok publish flow is live
-- and jobs start passing through this status, any row still in
-- 'processing' at rollback time would need moving to another status
-- first, same caveat every prior status-widening migration in this repo
-- has documented for itself.
