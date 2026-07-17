# 08 — Provider Layer

The **Provider Layer** is the boundary between "an Employee needs to generate text / embed a chunk / send a message" and "which specific external service does that today." No Employee, Capability, or workflow talks to OpenAI (or any vendor) directly — it talks to the Provider Router. See [architecture/provider-router.md](../architecture/provider-router.md) and [ADR-004](../adr/ADR-004-provider-router.md).

## Why this boundary exists

Today the entire product depends on one provider (OpenAI, via `src/lib/openai.ts`) and one chat model (`OPENAI_CHAT_MODEL`, default `gpt-4.1-mini`) and one embedding model (`text-embedding-3-small`). That is fine for v1 and should not be over-engineered into a multi-provider abstraction today (avoid over-engineering — Foundation v1 principle). What must be fixed *now*, once, is that every call site reaches the provider through one router, so that swapping or adding a provider later is a Provider Router change, not a grep-and-replace across every route handler.

## What the Provider Layer is responsible for

- Model/provider selection per Capability (today: single default per capability type).
- Per-Organization provider configuration overrides (future: bring-your-own-API-key).
- Usage/cost accounting hooks (future).

## What it is explicitly not

Not a orchestration engine, not a workflow engine, not a retry/fallback framework beyond what a single provider already needs. Those are separate concerns owned by the [Task Engine](../architecture/task-engine.md) and [Workflow Engine](../architecture/workflow-engine.md).
