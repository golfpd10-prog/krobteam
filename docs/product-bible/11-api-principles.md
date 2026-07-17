# 11 — API Principles

Full API design lives in [`docs/api/`](../api/00-overview.md). This chapter is the business-level rules the API must obey.

## Non-negotiable rules

1. **Every request is scoped to exactly one Organization.** There is no cross-tenant endpoint.
2. **Secretary Mali's endpoint is the only conversational surface.** Other endpoints (knowledge bases, tenants, conversations) are admin/operational surfaces for the Owner's dashboard, not additional "employees" the Owner talks to. See [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md).
3. **Next.js Route Handlers under `src/app/api/`, one resource per route file.** No separate API framework/server.
4. **Responses are JSON, errors carry a human-readable `message`.** Match the existing convention in `company-brain/chat` (`{ error, message }` on failure).
5. **No endpoint bypasses the Provider Router, Department Router, or Task Engine to "shortcut" a workflow.** If a route handler is doing routing/assignment logic inline, that logic belongs in the engine, not the route.

## Why not GraphQL / tRPC / a separate API service

The existing surface is plain REST Route Handlers and that has been sufficient for every feature shipped so far (Company Brain, Knowledge Assistant, Knowledge Bases, Tenants, Conversations, Customers). Do not introduce a new API paradigm to solve a problem that hasn't occurred yet (avoid over-engineering).
