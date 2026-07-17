# API: Versioning Strategy

## Current state

No version prefix in any existing route (`/api/company-brain/chat`, not `/api/v1/company-brain/chat`). This is the correct state for an internal admin API with a single consumer (this Next.js frontend itself) — versioning solves a problem (multiple independent consumers evolving at different rates) that does not exist yet.

## Target policy

1. **Do not introduce a `/v1/` prefix speculatively.** Add it only when a second consumer of this API exists that cannot upgrade in lockstep with the frontend (e.g. a public API, a mobile app, a partner integration).
2. **Until then, breaking changes are made in place**, coordinated with the one consumer (this repo's own frontend) in the same change.
3. **When versioning is introduced**, it is path-based (`/api/v1/...`), not header-based — simplest to reason about and consistent with Next.js route-file conventions (a new version is a new route file, not conditional logic inside one).
4. **Secretary Mali's endpoint is the first candidate for external versioning** if/when a public or partner-facing Secretary Mali API is ever exposed beyond this admin frontend — tracked as a future consideration in [product-bible/18-future-roadmap.md](../product-bible/18-future-roadmap.md) (Marketplace phase), not designed further now.

## Why this is deliberately thin

Versioning strategy is one of the easiest things to over-engineer speculatively. Foundation v1's commitment is only: *don't add a prefix until there's a second consumer*, and *when you do, it's a path segment*. Nothing else needs to be decided yet.
