# Architecture: Department Router

Business definition: [product-bible/04-department-structure.md](../product-bible/04-department-structure.md), [ADR-002](../adr/ADR-002-department-router.md).

## Status: Implemented (Milestone 1 — Marketing Department Core Architecture)

`src/lib/department-router.ts` — `routeDepartmentRequest({ tenantId, requestText })`.

## Responsibility

Given a work request from Secretary Mali (natural language), determine which Department (and therefore which Manager) should own the resulting Task — **or determine that it cannot, confidently, and say so.**

## Confidence-based routing (non-negotiable behavior)

The Router never guesses. It returns exactly one of two outcomes:

```
routeDepartmentRequest({ tenantId, requestText })
        │
        ▼
  Load active managers for tenant (candidates = Department list, derived from managers.role)
        │
        ▼
  Classify request against candidates via a single constrained LLM call
  → { department: string | null, confidence: 0..1, reasoning: string }
        │
        ├── matched an existing Department AND confidence ≥ 0.6
        │        → { status: "routed", managerId, department, confidence, reasoning }
        │
        └── no match, OR confidence < 0.6, OR zero Departments exist
                 → { status: "needs_clarification", candidates, clarifyingQuestion }
```

`CONFIDENCE_THRESHOLD = 0.6` is a named constant in the module — tune it based on observed false-route rates, don't hardcode a second copy elsewhere.

## Why "needs_clarification" is a first-class result, not an error

Per the Owner's explicit direction: **if the Router isn't confident, Secretary Mali asks the Owner — it never guesses.** This resolves [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md) risk #7 (previously "undesigned ambiguity fallback"). `needs_clarification` carries the candidate Department list and a ready-to-send clarifying question in Thai, so Secretary Mali can relay it directly without composing one itself — see [workflows/department-routing.md](../workflows/department-routing.md).

## Why the LLM must only choose from a supplied candidate list

The system prompt explicitly forbids selecting a Department outside the list passed in the same call, and the code independently re-verifies the returned `department` string matches a real candidate (case-insensitively) before ever trusting it — a hallucinated Department name that isn't in `managers` falls through to `needs_clarification`, never silently creates a Task against a nonexistent Department.

## Tenant boundary

The Router only ever selects among `managers` rows for the requesting Organization's `tenant_id` — see [Organization Model](organization-model.md).

## What this milestone does not include

Task creation from a `"routed"` result, and wiring this module into the live `POST /api/company-brain/chat` endpoint, are Phase 3 ("Secretary Integration") — not built by this module. `routeDepartmentRequest` is a pure decision function; it does not touch `tasks`.
