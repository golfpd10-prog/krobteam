BEGIN;

ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS internal_only BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN knowledge_documents.internal_only IS
  'When true, excluded from semantic search for Owner-facing chat sessions (src/lib/semantic-search.ts excludeInternalOnly) -- for documents that describe Goblin AI''s own internal operations (e.g. staff codenames/org structure) that got uploaded into a tenant-facing Knowledge Base but must never be quoted back to that tenant''s Owner. Admin sessions are unaffected.';

COMMIT;
