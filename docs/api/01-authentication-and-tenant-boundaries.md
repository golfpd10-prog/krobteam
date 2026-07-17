# API: Authentication & Tenant Boundaries

## Current state

No authentication layer is visible in the routes inspected — `tenantId`/`knowledgeBaseId` are passed directly in request bodies/params (e.g. `company-brain/chat`'s `{ tenantId, knowledgeBaseId, ... }`). This is acceptable for a single-admin, pre-multi-user-per-Organization stage, but is a named gap, not a permanent design — see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md) risks.

## Target design

1. **Every request resolves a `tenant_id` from an authenticated session**, not from a client-supplied body field. Client-supplied `tenantId` (as `company-brain/chat` accepts today) must be treated as a hint to validate against the session's tenant, never as the sole source of truth, once auth exists.
2. **The Owner's session maps to exactly one Organization.** Multi-Organization Owners (agencies managing several clients) are an Enterprise-phase concern (see [product-bible/18-future-roadmap.md](../product-bible/18-future-roadmap.md)), not Foundation v1.
3. **No endpoint accepts a `tenant_id` for one Organization while authenticated as another** — this is the entire security boundary; every other access-control question (which Department, which Employee) is authorization *within* an already-established tenant, not across tenants.

## Why no auth framework is chosen here

Foundation v1 freezes the *boundary rule* (one session → one Organization → every query scoped to it), not a specific auth library. Choosing NextAuth/Clerk/custom JWT is an implementation decision made when auth is actually built, against this rule — avoid over-engineering by picking infrastructure before it's needed.

## Secretary Mali's endpoint specifically

Because it's the single Owner-facing conversational surface ([ADR-005](../adr/ADR-005-secretary-mali-single-interface.md)), it is the highest-value target for tenant-boundary enforcement — any auth work should land here first.
