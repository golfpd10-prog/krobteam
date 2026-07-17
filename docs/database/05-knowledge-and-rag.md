# Database: Knowledge & RAG

Status: **Implemented**. Business definition: [product-bible/17-rag-knowledge-architecture.md](../product-bible/17-rag-knowledge-architecture.md), [architecture/knowledge-engine.md](../architecture/knowledge-engine.md), [architecture/rag.md](../architecture/rag.md).

## Core tables (implemented, columns inferred from `src/lib/semantic-search.ts` and route handlers)

```
knowledge_bases (id, tenant_id, kb_name, kb_description, created_at, ...)
knowledge_documents (id, knowledge_base_id, tenant_id, title, source, type, raw_content, created_at, ...)
knowledge_chunks (
  id, tenant_id, knowledge_base_id, document_id,
  chunk_index, chunk_text, token_estimate, metadata,
  embedding (pgvector), embedding_model,
  created_at, ...
)
```

## ER relationship

```
tenants (1) ──< knowledge_bases (1) ──< knowledge_documents (1) ──< knowledge_chunks
```

## Search-scoring tables

`combined_candidates`, `hybrid_scores`, `raw_scores`, `search_input`, `text_candidates`, `vector_candidates` were detected in the live schema but are not referenced by any application route directly — they appear to be intermediate/working tables used by the hybrid search SQL inside `src/lib/semantic-search.ts` or an adjacent process. **Do not assume their exact structure from this document** — read `src/lib/semantic-search.ts` directly before depending on them, since their column layout is not confirmed here.

## Why every chunk carries both `tenant_id` and `knowledge_base_id`

`tenant_id` enforces the Organization boundary (see [01-organization-and-tenancy.md](01-organization-and-tenancy.md)); `knowledge_base_id` scopes retrieval to the specific collection the caller selected (an Organization may have multiple Knowledge Bases). Both are required predicates on every search query — never trust `knowledge_base_id` alone to imply the correct tenant.

## Future Employee-scoped knowledge

Not yet modeled: which Knowledge Base(s) a specific Employee is allowed to search. Today every Knowledge Base is selectable by the caller (Owner via UI, or Secretary Mali). Per-Employee knowledge scoping is named in [product-bible/17-rag-knowledge-architecture.md](../product-bible/17-rag-knowledge-architecture.md#future-expansion) as deferred, not designed now.
