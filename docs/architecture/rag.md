# Architecture: RAG (Retrieval-Augmented Generation)

Business definition: [product-bible/17-rag-knowledge-architecture.md](../product-bible/17-rag-knowledge-architecture.md). Ingestion side: [knowledge-engine.md](knowledge-engine.md).

## Retrieval (implemented)

`src/lib/semantic-search.ts` — hybrid search per query:

- **Vector score**: cosine similarity between query embedding and chunk embedding (pgvector).
- **Text score**: full-text match.
- **Hybrid score**: `0.7 × vector + 0.3 × text` (`VECTOR_WEIGHT` / `TEXT_WEIGHT` constants).
- Bounded by `topK` (default 5, max 20), always scoped to one `tenantId` + `knowledgeBaseId`.

## Context building (implemented)

Both `company-brain/chat` and `knowledge-assistant` routes assemble the top-K results into a numbered context block (`[1]`, `[2]`, …), capped at `MAX_CONTEXT_CHARACTERS` (30000), stopping before truncating a block mid-way. Citations returned to the caller carry `chunkId`, `documentId`, scores, and rank — enabling the UI to show provenance, not just an answer.

## Generation (implemented)

System prompt constrains the model to: use Retrieved Knowledge as the only source of fact, never fabricate, answer in the question's language, cite with `[1]`/`[2]`/etc. matching context numbering, and say plainly when information is insufficient. This constraint is the product's core trust mechanism (grounded, citable answers) and must be preserved by any future Employee that reuses this pipeline — not weakened per-Employee.

## Retrieval query construction

Not just the latest question — `buildRetrievalQuery` folds in the last 3 Owner turns so pronouns/follow-ups resolve correctly. This is a deliberate design choice for conversational RAG (as opposed to single-shot RAG in `knowledge-assistant`, which does not fold in history the same way — that's a real, existing divergence between the two entry points, not a bug, but worth reconciling once Secretary Mali fully absorbs both).

## Future expansion (not designed now)

Re-ranking, multi-Knowledge-Base retrieval per query, and per-Employee knowledge scoping are anticipated (see [product-bible/17-rag-knowledge-architecture.md](../product-bible/17-rag-knowledge-architecture.md#future-expansion)) but out of scope until a concrete Employee needs them.
