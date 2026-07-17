BEGIN;

CREATE TABLE IF NOT EXISTS content_items (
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

  sequence INTEGER NOT NULL,

  content_json JSONB NOT NULL,

  status VARCHAR(30) NOT NULL DEFAULT 'generated',

  revision_note TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT content_items_sequence_check CHECK (sequence > 0),
  CONSTRAINT content_items_status_check CHECK (
    status IN ('generated', 'revision_requested', 'revising', 'revised', 'revision_failed')
  ),
  CONSTRAINT content_items_workflow_sequence_unique UNIQUE (workflow_id, sequence)
);

CREATE INDEX IF NOT EXISTS content_items_workflow_id_idx
  ON content_items (workflow_id);

CREATE INDEX IF NOT EXISTS content_items_task_id_idx
  ON content_items (task_id);

CREATE INDEX IF NOT EXISTS content_items_tenant_id_idx
  ON content_items (tenant_id);

COMMENT ON TABLE content_items IS
  'One row per Content Writer item within a Marketing Workflow, addressable independently so a single item can be revised (per-item "ขอแก้ไข") without re-running the whole workflow. content_json holds the ContentWriterItem shape (title/hook/caption/etc.). Seeded from marketing_workflow_steps.output_json when the content_writer step completes; content_json is the live/current value and can drift from that original snapshot after a revision.';

COMMIT;
