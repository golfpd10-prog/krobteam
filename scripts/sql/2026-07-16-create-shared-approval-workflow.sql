BEGIN;

-- Shared Approval Workflow: one approval architecture for every Department,
-- not a Marketing-only table. Department-specific workflow tables
-- (e.g. marketing_workflows) are referenced generically via
-- (workflow_type, workflow_id) rather than a hard foreign key, so this
-- table can be reused by any future Department workflow without migration.

CREATE TABLE IF NOT EXISTS workflow_approvals (
  id BIGSERIAL PRIMARY KEY,

  tenant_id BIGINT NOT NULL
    REFERENCES tenants(id)
    ON DELETE CASCADE,

  task_id BIGINT NOT NULL
    REFERENCES tasks(id)
    ON DELETE CASCADE,

  department_key VARCHAR(50) NOT NULL,

  workflow_type VARCHAR(50) NOT NULL,

  workflow_id BIGINT NOT NULL,

  workflow_step_id BIGINT,

  approval_type VARCHAR(50) NOT NULL,

  title TEXT NOT NULL,

  description TEXT,

  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'approved',
        'rejected',
        'cancelled',
        'expired'
      )
    ),

  requested_by_type VARCHAR(30) NOT NULL,

  requested_by_key VARCHAR(100),

  requested_by_name TEXT,

  decision_by TEXT,

  decision_note TEXT,

  request_payload JSONB,

  decision_payload JSONB,

  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  decided_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS
  workflow_approvals_tenant_id_idx
ON workflow_approvals(tenant_id);

CREATE INDEX IF NOT EXISTS
  workflow_approvals_task_id_idx
ON workflow_approvals(task_id);

CREATE INDEX IF NOT EXISTS
  workflow_approvals_workflow_lookup_idx
ON workflow_approvals(workflow_type, workflow_id);

CREATE INDEX IF NOT EXISTS
  workflow_approvals_status_idx
ON workflow_approvals(status);

CREATE INDEX IF NOT EXISTS
  workflow_approvals_requested_at_idx
ON workflow_approvals(requested_at DESC);

-- Only one pending approval may exist per Workflow gate at a time -- this
-- is the database-level backstop for "no duplicate approval requests /
-- no duplicate AI calls" behind the application-level check in
-- createApprovalRequest().
CREATE UNIQUE INDEX IF NOT EXISTS
  workflow_approvals_pending_gate_unique
ON workflow_approvals(
  workflow_type,
  workflow_id,
  COALESCE(workflow_step_id, 0)
)
WHERE status = 'pending';

-- Additive status values needed for the Approval Gate to pause a Workflow
-- in place and have that reflected on both the Workflow and the Task,
-- without inventing a new lifecycle or breaking existing rows (existing
-- rows keep their current status, which remains valid under both the old
-- and new CHECK constraint).

ALTER TABLE marketing_workflows
  DROP CONSTRAINT IF EXISTS marketing_workflows_status_check;

ALTER TABLE marketing_workflows
  ADD CONSTRAINT marketing_workflows_status_check
  CHECK (
    status IN (
      'pending',
      'running',
      'waiting_approval',
      'completed',
      'completed_with_errors',
      'failed',
      'rejected',
      'cancelled'
    )
  );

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
      'cancelled'
    )
  );

ALTER TABLE tasks
  DROP CONSTRAINT IF EXISTS tasks_status_check;

ALTER TABLE tasks
  ADD CONSTRAINT tasks_status_check
  CHECK (
    status IN (
      'open',
      'in_progress',
      'waiting_approval',
      'done',
      'cancelled'
    )
  );

COMMIT;
