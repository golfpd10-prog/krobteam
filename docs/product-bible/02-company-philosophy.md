# 02 — Company Philosophy

These principles are older than, and take priority over, any individual architecture decision. When a document elsewhere in this repository seems to conflict with a specific technical choice, these principles are the tiebreaker.

## Revenue First

Every phase of the roadmap is ordered by what can generate or protect revenue soonest, not by what is architecturally elegant. See [Future Roadmap](18-future-roadmap.md) and [ADR-006](../adr/ADR-006-marketing-first-strategy.md).

## MVP First

Ship the minimum version of a concept that proves it works end-to-end before generalizing it. The existing `managers` / `tasks` tables (see [Database Design](../database/00-overview.md)) are a deliberate MVP-first slice of the full [Task Lifecycle](15-task-lifecycle.md) — not a mistake to be redesigned away, a foundation to be extended.

## Execution First

Documentation and architecture exist to make execution faster and safer, not to replace it or delay it indefinitely. This Foundation freeze is a one-time milestone specifically so that future work stops re-litigating architecture and starts executing against it.

## Feature Complete Before Polish

An Employee, workflow, or department is not "half-built" for the sake of a nicer UI later. Correctness and completeness of the underlying workflow come before visual polish.

## Do not replace the current architecture

Next.js (App Router) + PostgreSQL/pgvector + `src/lib/db.ts` + OpenAI + Docker + n8n is the standing architecture. Foundation v1 extends this stack; it does not propose a replacement stack.

## Reuse before creating

Before adding a new table, endpoint, component, or concept, check whether an existing one already covers it. The [Naming Conventions](13-naming-conventions.md) chapter and [Canonical Ownership](../adr/) rule exist to make this checkable rather than a matter of memory.
