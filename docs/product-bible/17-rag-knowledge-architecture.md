# 17 — RAG / Knowledge Architecture

The complete retrieval pipeline, already implemented for the Knowledge Assistant and Company Brain:

```
Knowledge Base
      ↓
Documents
      ↓
Chunks
      ↓
Embeddings
      ↓
Semantic Search
      ↓
Context Builder
      ↓
Employee
```

## Stage meaning and current implementation

| Stage | Meaning | Implemented in |
|---|---|---|
| Knowledge Base | Named collection scoped to an Organization | `knowledge_bases` table |
| Documents | Uploaded source material (`.pdf`, `.docx` via `mammoth`/`pdf-parse`) | `knowledge_documents`, `src/app/api/knowledge-bases/[id]/documents/upload/route.ts` |
| Chunks | Documents split into retrievable units | `knowledge_chunks`, `src/lib/chunk.ts` |
| Embeddings | Vector representation of each chunk | `text-embedding-3-small` (1536-dim), via `src/lib/openai.ts` |
| Semantic Search | Hybrid vector + full-text ranking | `src/lib/semantic-search.ts` — 0.7 vector weight / 0.3 text weight |
| Context Builder | Assembles top-K chunks into a bounded prompt context with citations | `buildKnowledgeContext` / `buildContext` in the route handlers |
| Employee | Consumes context, produces a grounded, cited answer | Company Brain (`Secretary Mali`'s underlying engine) and Knowledge Assistant |

## Why this is documented as the canonical RAG pipeline

This exact pipeline already runs in production code across two entry points (`company-brain/chat`, `knowledge-assistant`). Any future Employee that needs grounded knowledge reuses this pipeline — it is not rebuilt per-Employee. See [architecture/rag.md](../architecture/rag.md) and [architecture/knowledge-engine.md](../architecture/knowledge-engine.md).

## Relationship to Company Brain and Secretary Mali

"Company Brain" is the current name for the RAG-plus-generation engine sitting behind the `/api/company-brain/chat` endpoint. In the Foundation model, **Secretary Mali is the persona and orchestrator; Company Brain is the knowledge-reasoning engine she (and other Employees) call into.** They are not competing concepts — Company Brain is a capability Secretary Mali (and future Employees) use. See [architecture/secretary-mali.md](../architecture/secretary-mali.md).

## Future expansion

Multi-Knowledge-Base retrieval per Task, per-Employee knowledge scoping, and re-ranking are anticipated but explicitly not designed until a concrete Employee needs them (MVP First).
