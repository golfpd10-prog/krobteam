# Architecture: Provider Router

Business definition: [product-bible/08-provider-layer.md](../product-bible/08-provider-layer.md), [ADR-004](../adr/ADR-004-provider-router.md).

## Current implementation reality

`src/lib/openai.ts` (`getOpenAIClient()`) is called directly from route handlers (`company-brain/chat`, `knowledge-assistant`). Model selection is `process.env.OPENAI_CHAT_MODEL || "gpt-4.1-mini"`, duplicated as a literal default in more than one route. There is exactly one provider (OpenAI) and no routing decision actually made today — the name "Provider Router" describes the target consolidation point, not existing code.

## Target design

```
Capability execution
        │
        ▼
Provider Router
  - resolve provider + model for (Organization, Capability)
  - default: OpenAI, per-capability model (chat vs embedding)
  - future: per-Organization override, multi-provider fallback
        │
        ▼
  Provider SDK call (OpenAI today)
```

Concretely: introduce one module (e.g. `src/lib/provider-router.ts`) that every capability-executing code path calls instead of importing `getOpenAIClient()` directly, and that owns the `OPENAI_CHAT_MODEL` / embedding-model defaults in one place instead of duplicated literals.

## Why consolidate now, before adding a second provider

Not to build multi-provider support today (there is no second provider and no request for one — avoid over-engineering) but because the *call sites* duplicating "which model, with what default" are a real, existing cost: today, changing the default chat model requires editing multiple route handlers. Consolidating the call site is a small, mechanical refactor; it does not require building provider abstraction, retries, or fallback logic that has no current use case.

## Explicitly out of scope for Foundation v1

- Multi-provider fallback/failover.
- Per-Organization bring-your-own-API-key.
- Cost/usage accounting.

These are named so they are designed once, later, against this same Router — not reinvented ad hoc per feature.
