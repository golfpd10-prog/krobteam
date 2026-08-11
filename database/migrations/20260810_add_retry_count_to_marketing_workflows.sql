BEGIN;

-- Owner decision (2026-08-10): failed Marketing Workflows (status='failed'
-- on marketing_workflows) used to require the Owner to notice and manually
-- re-trigger them (no such button existed anywhere -- see
-- task-status.ts's workflowFailed comment). Instead of adding a manual
-- retry button as the primary mechanism, a capped automatic retry sweep
-- (src/lib/marketing-workflow-retry.ts, run via
-- /api/system/marketing/retry-failed-workflows on a crontab, same shape as
-- check-token-expiry-cron.sh) resumes failed workflows from their last
-- checkpoint (resumeMarketingWorkflow already supports this, see
-- marketing-workflow.ts's runMarketingWorkflow reuse branch). This column
-- is what keeps the sweep from retrying the same permanently-broken
-- workflow forever -- once retry_count reaches the sweep's cap, the
-- automatic sweep stops picking that row up, but the Owner can still force
-- a manual retry from /app/activity (uncapped, since it's an explicit
-- human decision, not an automatic loop).
ALTER TABLE marketing_workflows
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0
    CHECK (retry_count >= 0);

COMMIT;
