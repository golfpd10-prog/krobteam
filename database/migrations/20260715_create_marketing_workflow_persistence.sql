BEGIN;

CREATE TABLE IF NOT EXISTS marketing_workflows (
  id BIGSERIAL PRIMARY KEY,

  task_id BIGINT NOT NULL
    REFERENCES tasks(id)
    ON DELETE CASCADE,

  tenant_id BIGINT NOT NULL
    REFERENCES tenants(id)
    ON DELETE CASCADE,

  knowledge_base_id BIGINT NOT NULL
    REFERENCES knowledge_bases(id)
    ON DELETE RESTRICT,

  request_text TEXT NOT NULL,

  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'running',
        'completed',
        'completed_with_errors',
        'failed',
        'cancelled'
      )
    ),

  current_step INTEGER NOT NULL DEFAULT 0
    CHECK (current_step >= 0),

  total_steps INTEGER NOT NULL DEFAULT 6
    CHECK (total_steps > 0),

  manager_analysis JSONB,

  final_result JSONB,

  error TEXT,

  started_at TIMESTAMPTZ,

  completed_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS marketing_workflow_steps (
  id BIGSERIAL PRIMARY KEY,

  workflow_id BIGINT NOT NULL
    REFERENCES marketing_workflows(id)
    ON DELETE CASCADE,

  task_id BIGINT NOT NULL
    REFERENCES tasks(id)
    ON DELETE CASCADE,

  tenant_id BIGINT NOT NULL
    REFERENCES tenants(id)
    ON DELETE CASCADE,

  step_order INTEGER NOT NULL
    CHECK (step_order > 0),

  step_key VARCHAR(100) NOT NULL,

  step_title TEXT NOT NULL,

  step_purpose TEXT,

  employee_key VARCHAR(100) NOT NULL,

  employee_name TEXT NOT NULL,

  employee_role TEXT NOT NULL,

  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'running',
        'completed',
        'blocked',
        'failed',
        'cancelled'
      )
    ),

  input_json JSONB,

  output_json JSONB,

  error TEXT,

  started_at TIMESTAMPTZ,

  completed_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT marketing_workflow_steps_workflow_order_unique
    UNIQUE (workflow_id, step_order),

  CONSTRAINT marketing_workflow_steps_workflow_key_unique
    UNIQUE (workflow_id, step_key)
);

CREATE INDEX IF NOT EXISTS
  marketing_workflows_task_id_idx
ON marketing_workflows(task_id);

CREATE INDEX IF NOT EXISTS
  marketing_workflows_tenant_id_idx
ON marketing_workflows(tenant_id);

CREATE INDEX IF NOT EXISTS
  marketing_workflows_status_idx
ON marketing_workflows(status);

CREATE INDEX IF NOT EXISTS
  marketing_workflows_created_at_idx
ON marketing_workflows(created_at DESC);

CREATE INDEX IF NOT EXISTS
  marketing_workflow_steps_workflow_id_idx
ON marketing_workflow_steps(workflow_id);

CREATE INDEX IF NOT EXISTS
  marketing_workflow_steps_task_id_idx
ON marketing_workflow_steps(task_id);

CREATE INDEX IF NOT EXISTS
  marketing_workflow_steps_status_idx
ON marketing_workflow_steps(status);

CREATE INDEX IF NOT EXISTS
  marketing_workflow_steps_employee_key_idx
ON marketing_workflow_steps(employee_key);

COMMIT;
