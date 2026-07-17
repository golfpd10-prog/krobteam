# ADR-002: Department Router

## Status

Accepted

## Context

The Owner speaks in natural language ("ask marketing to draft a post"). Without a routing layer, the Owner would need to know internal structure — which Manager, which endpoint — to get anything done, breaking the single-interface promise ([ADR-005](ADR-005-secretary-mali-single-interface.md)).

## Decision

Introduce a **Department Router** as the component that classifies a work request into one of the Organization's existing Departments (backed by the existing `managers.role` values), using **confidence-based routing**: route only when the classifier both matches an existing Department and clears a confidence threshold; otherwise return a clarifying question for Secretary Mali to ask the Owner. The Router never guesses. See [architecture/department-router.md](../architecture/department-router.md).

## Consequences

- Secretary Mali never needs to know Department internals — she calls the Router and gets either a routed Manager or a clarifying question back.
- Departments remain a fixed, product-defined set (see [product-bible/04-department-structure.md](../product-bible/04-department-structure.md)); the Router selects among them, it does not invent new ones.
- Implemented as a single constrained LLM classification call against known `managers.role` strings — no separate ML infrastructure.
- Ambiguous requests are handled by design, not left as an open risk: confidence below threshold, no matching Department, or zero Departments all resolve to `needs_clarification`, never a best-guess Task. Implemented in `src/lib/department-router.ts` (Milestone 1 — Marketing Department Core Architecture).
