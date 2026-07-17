# ADR-006: Marketing-First Strategy

## Status

Accepted. Seed-data reconciliation resolved — see Consequences.

## Context

Revenue First requires picking the Department whose first workflow proves commercial value fastest, with the least risk if the AI gets something wrong. Content drafting (blog posts, social copy) is high-frequency, clearly delegable, and low-risk-per-mistake (a bad draft is reviewed and discarded, unlike a bad invoice or a bad customer reply).

## Decision

**Marketing is Phase 1** of the departmental rollout ([product-bible/18-future-roadmap.md](../product-bible/18-future-roadmap.md)), ahead of Accounting, Sales, HR, and Development, despite Accounting already having a seeded Manager (`May`) and Marketing not.

## Consequences

- The first Worker Employee and first non-knowledge Workflow built after this Foundation freeze should target Marketing content drafting — see [architecture/marketing-department.md](../architecture/marketing-department.md) and [workflows/marketing-workflow.md](../workflows/marketing-workflow.md).
- **Resolved 2026-07-15**: the Owner chose to relabel Growth rather than add a fifth Manager. Khaohom's `managers.role` is now `Marketing Manager` (`scripts/sql/2026-07-15-seed-marketing-department.sql`). "Growth" no longer exists as a distinct Department — see [product-bible/04-department-structure.md](../product-bible/04-department-structure.md#resolved-marketing).
- This resolution unblocked Milestone 1 (Marketing Department Core Architecture): Marketing is now a real, routable Department via the [Department Router](../architecture/department-router.md).
