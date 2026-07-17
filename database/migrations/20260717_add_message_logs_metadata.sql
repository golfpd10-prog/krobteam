BEGIN;

ALTER TABLE message_logs
  ADD COLUMN IF NOT EXISTS metadata JSONB;

COMMENT ON COLUMN message_logs.metadata IS
  'Structured payload for the assistant turn (secretary insights, citations, taskCreated, generation info) so rich UI (e.g. Secretary Mali task cards) can be reconstructed when a chat session is resumed. Null for rows written before this column existed or for turns with no structured data.';

COMMIT;
