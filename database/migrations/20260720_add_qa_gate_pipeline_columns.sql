BEGIN;

-- Phase 2 QA pipeline (เหนือ -> พลอย -> มะลิ -> Owner). A gate's
-- revision_required decision reruns only the targeted creative step(s),
-- not the whole workflow -- revision attempts are appended as new step
-- rows (not overwritten in place) so getLatestCompletedStepOutput() /
-- getCompletedEmployeeOutput() (which already pick "the latest completed
-- row for this employee_key") keep working unchanged, and so a completed
-- task's content preview / download still reflects the final, approved
-- attempt.

ALTER TABLE marketing_workflow_steps
  ADD COLUMN IF NOT EXISTS revision_of_step_order INTEGER,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 1
    CHECK (attempt_count > 0);

COMMENT ON COLUMN marketing_workflow_steps.revision_of_step_order IS
  'Set only on a re-run row created after a QA gate (nua_review/ploy_review/mali_review) asked for a revision -- points at the step_order of the original creative step being redone. Null for every normal, first-attempt step.';

COMMENT ON COLUMN marketing_workflow_steps.attempt_count IS
  'How many times this row''s QA gate has been run for the current bounce-back cycle. Only meaningful for nua_review/ploy_review/mali_review rows, which are reset in place (not appended) on each retry so this counter stays with a single row. Capped at 3 by the workflow engine -- a 4th rejection forces the workflow into a "needs Owner review" state instead of looping again.';

-- Additive status value: a creative step whose output a QA gate rejected
-- and is about to be regenerated. Distinct from 'blocked' (which means
-- "cannot proceed at all, missing information") -- revision_requested
-- means "will be retried automatically with the gate's feedback".
ALTER TABLE marketing_workflow_steps
  DROP CONSTRAINT IF EXISTS marketing_workflow_steps_status_check;

ALTER TABLE marketing_workflow_steps
  ADD CONSTRAINT marketing_workflow_steps_status_check
  CHECK (
    status IN (
      'pending',
      'running',
      'waiting_approval',
      'completed',
      'blocked',
      'failed',
      'cancelled',
      'revision_requested'
    )
  );

CREATE INDEX IF NOT EXISTS
  marketing_workflow_steps_revision_of_step_order_idx
ON marketing_workflow_steps(workflow_id, revision_of_step_order)
WHERE revision_of_step_order IS NOT NULL;

COMMIT;
