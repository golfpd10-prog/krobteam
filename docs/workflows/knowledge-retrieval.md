# Workflow: Knowledge Retrieval

Status: **Implemented**. The one fully-built workflow today, via `POST /api/company-brain/chat`.

## Participants

Owner → Secretary Mali → Company Brain (RAG pipeline)

## Steps

1. Owner asks a question.
2. Secretary Mali resolves/creates a `sessions` row and loads up to 10 prior turns from `message_logs`.
3. Retrieval query built from the last 3 Owner turns + current question.
4. [Semantic Search](../architecture/knowledge-engine.md) runs hybrid vector+text search against the selected Knowledge Base, scoped to `tenant_id`.
5. Context Builder assembles top-K chunks (bounded to 30,000 characters) with numbered citations.
6. LLM generates an answer constrained to cite only Retrieved Knowledge (see [architecture/rag.md](../architecture/rag.md)).
7. Turn persisted to `message_logs`; answer + citations + token usage returned to the Owner.

## Review step: intentionally absent

Unlike Task-producing workflows, Knowledge Retrieval has no Manager Review step — a grounded, cited Q&A answer is not "work product" requiring sign-off, it's an informational response the Owner can verify via its own citations. This is a deliberate exception to "every workflow has a review step" ([product-bible/09-workflow-rules.md](../product-bible/09-workflow-rules.md)) — Knowledge Retrieval never creates a Task in the first place.

## Divergence to reconcile

`knowledge-assistant` (the admin diagnostic tool) runs a similar but not identical pipeline (no conversation-history folding into the retrieval query). Both are legitimate today; unifying them behind one shared pipeline module is a cleanup opportunity, not a Foundation v1 blocker — see [architecture/rag.md](../architecture/rag.md).
