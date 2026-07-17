# Architecture: Knowledge Engine

Business definition: [product-bible/17-rag-knowledge-architecture.md](../product-bible/17-rag-knowledge-architecture.md). This document covers the ingestion side; [rag.md](rag.md) covers the retrieval+generation side.

## Ingestion pipeline (implemented)

```
Upload (PDF/DOCX)
   │  src/app/api/knowledge-bases/[id]/documents/upload/route.ts
   ▼
Text extraction (mammoth for .docx, pdf-parse for .pdf)
   ▼
knowledge_documents row (raw content + metadata)
   ▼
Chunking — src/lib/chunk.ts
   ▼
knowledge_chunks row per chunk
   ▼
Embedding — OpenAI text-embedding-3-small (1536-dim), stored via pgvector
```

## Storage

`knowledge_bases` (Organization-scoped collection) → `knowledge_documents` (one upload) → `knowledge_chunks` (one retrievable unit, with its embedding vector). See [Database Design — Knowledge & RAG](../database/05-knowledge-and-rag.md) for full column-level detail.

## Chunking strategy

Owned by `src/lib/chunk.ts` — this document does not restate its internal algorithm (avoid duplication; read the source for exact chunk-size/overlap behavior). The architectural commitment is only: **chunking is a document-ingestion-time concern, isolated in one module**, so retrieval code never needs to know how a chunk was produced.

## Why a separate document from RAG

Ingestion (get knowledge into the database) and retrieval+generation (get knowledge back out, grounded into an answer) are different failure modes and different lifecycles — a document can be re-ingested/re-chunked without touching retrieval code, and retrieval/ranking can be tuned without touching ingestion. See [rag.md](rag.md) for the retrieval half.
