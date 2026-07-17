# Architecture: Company Memory

Business definition: [product-bible/16-memory-architecture.md](../product-bible/16-memory-architecture.md).

## What it is

Facts true about the whole Organization regardless of which Employee or conversation is active — brand voice, standing instructions ("never quote a price over chat"), company policies. Scoped to `tenant_id`, shared by every Employee in that Organization.

## Current implementation reality

Not implemented as a distinct system. The closest existing analog is Knowledge Base documents (`knowledge_bases`/`knowledge_documents`), which are retrieved the same way any other knowledge is (via [RAG](rag.md)) rather than being always-loaded standing instructions.

## Target design

```
company_memory (tenant_id, key, value, updated_at)
```

A small key/value or short-document table, loaded in full (not via semantic search — it's meant to be small and always-relevant) into every Employee's system context alongside its Prompt. Contrast with Knowledge Base content, which is large and retrieved selectively via RAG.

## Why separate from Knowledge Base

Knowledge Base content answers "what does the company know." Company Memory answers "what must every Employee always behave like/respect." Conflating them would force every standing instruction through semantic search, which is unreliable for "always apply this" rules — a top-K retrieval can miss a rule that should never be missed.

## Build trigger

Do not build this table until at least one real standing instruction is needed by a shipped Employee (MVP First) — Foundation v1 defines its shape so it isn't invented differently per Department later.
