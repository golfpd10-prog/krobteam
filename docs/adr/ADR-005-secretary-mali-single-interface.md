# ADR-005: Secretary Mali as the Only Customer Interface

## Status

Accepted

## Context

Goblin AI has several operational surfaces already (Knowledge Assistant, Knowledge Bases admin, Tenants, Conversations, Customers). Without a rule, it would be easy to let Owners talk directly to individual Departments or tools, which reintroduces the "which agent do I ask" problem the product is meant to remove (see [product-bible/01-product-vision.md](../product-bible/01-product-vision.md)).

## Decision

**Secretary Mali is the only Employee the Owner ever converses with.** All other admin surfaces (Knowledge Bases, Tenants, Conversations, Customers) are operational/configuration screens for the Owner's dashboard, not additional conversational Employees. Every Department's work reaches the Owner through Secretary Mali, even when a human-in-the-loop dashboard view also exists for inspection.

## Consequences

- `company-brain/chat` (Secretary Mali's current implementation) remains the single conversational entry point as Departments/Employees are added behind it — see [architecture/secretary-mali.md](../architecture/secretary-mali.md).
- New Departments never ship their own chat endpoint. They ship as Employees reachable via the [Department Router](../architecture/department-router.md), behind Secretary Mali.
- Admin CRUD screens (Knowledge Bases, Tenants) remain distinct from conversational surfaces and are not to be confused with "additional Employees."

## Amendment (2026-07-15, discovered during Milestone 2 / Phase 3)

The first consequence above is **no longer true in practice** and hasn't been for some time. A dedicated `POST /api/secretary-mali/chat` endpoint (with its own มะลิ-branded prompt and structured-output schema) was built at some point without updating this ADR, and `company-brain/chat` was repointed to power the separate Knowledge Assistant feature instead. The result: two Owner-reachable conversational-shaped endpoints exist side by side — precisely the outcome this ADR says to avoid.

This was not introduced by Phase 3; it was discovered while wiring the Department Router in ([FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md) risk #8). Phase 3 wired the Router into `secretary-mali/chat`, since that is the endpoint the live Owner-facing page actually calls — the *correct* endpoint under this ADR's intent, even though it required deviating from what this ADR's text literally said. Reconciling the two endpoints back into one (per the original decision) is unresolved and tracked as follow-up work, not part of Phase 3's scope.
