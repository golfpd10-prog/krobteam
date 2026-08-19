BEGIN;

-- Studio -> Post end-to-end audit pass (2026-08-20), item #5: the retry
-- endpoint (publishing/jobs/[id]/retry) previously did SELECT ... WHERE
-- status='failed' as a plain read, then published, then UPDATE'd the
-- status afterwards -- two concurrent retry clicks (or a client retry
-- racing a slow first request) could both pass that read and both call
-- publishToChannel, posting the same content to the real platform twice.
--
-- 'retrying' is a transitional claim state: the retry route now does
-- UPDATE publishing_jobs SET status='retrying' WHERE id=$1 AND
-- status='failed' RETURNING id as its sole concurrency guard (same atomic
-- conditional-UPDATE-as-lock pattern already used by credits.ts's balance
-- updates). Postgres row-level locking guarantees only one concurrent
-- request's UPDATE can match a row still in 'failed', so only one
-- request proceeds to actually call the provider; the loser gets 0 rows
-- back and returns 409, exactly like today's "not in failed state" case.
--
-- No existing row can currently hold 'retrying' (didn't exist before this
-- migration), so widening the CHECK constraint is purely additive --
-- verified today's row counts are trivially small (12 total) and the
-- constraint definition confirmed to be exactly
-- ('pending'|'posted'|'failed') before this change. Postgres doesn't
-- support altering a CHECK constraint in place, so this drops and
-- re-adds it under the same name; rollback is the mirror DROP+ADD back
-- to the 3-value list (safe only if no row is left in 'retrying' at
-- rollback time -- the retry route always transitions out of it to
-- either 'posted' or 'failed' by the time the request completes).
ALTER TABLE publishing_jobs
  DROP CONSTRAINT publishing_jobs_status_check;

ALTER TABLE publishing_jobs
  ADD CONSTRAINT publishing_jobs_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'retrying'::text, 'posted'::text, 'failed'::text]));

COMMIT;
