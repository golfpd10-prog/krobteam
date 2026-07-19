BEGIN;

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES sessions(session_id);

CREATE INDEX IF NOT EXISTS tasks_session_id_idx ON tasks(session_id);

COMMENT ON COLUMN tasks.session_id IS
  'Secretary Mali chat session that created this Task (source = secretary_mali). Lets server-side flows (e.g. approve-triggered file delivery) write follow-up assistant messages back into the originating conversation instead of only rendering them client-side. Null for manually created Tasks.';

COMMIT;
