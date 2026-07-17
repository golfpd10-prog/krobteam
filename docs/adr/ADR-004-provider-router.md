# ADR-004: Provider Router

## Status

Accepted

## Context

Every AI call today goes directly through `src/lib/openai.ts`, with the default model/embedding choice duplicated as literals across multiple route handlers (`company-brain/chat`, `knowledge-assistant`). There is exactly one provider in use; the risk being addressed is call-site duplication, not multi-provider need.

## Decision

Introduce a single **Provider Router** module that every Capability-executing code path calls to resolve provider + model, replacing direct `getOpenAIClient()` calls scattered across route handlers. See [architecture/provider-router.md](../architecture/provider-router.md).

## Consequences

- Changing a default model/provider becomes a one-file change, not a multi-file grep-and-replace.
- No multi-provider abstraction, fallback, or per-Organization override is built now — those are explicitly deferred, named so they're designed against this same Router later rather than reinvented ad hoc.
- This is a refactor of existing call sites more than new infrastructure — scoped deliberately small to avoid over-engineering a problem (multi-provider support) that does not exist yet.
