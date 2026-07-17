# Workflow: Marketing Workflow

Status: **Designed, not implemented** — the first non-knowledge workflow to build (Phase 2 of the implementation roadmap, see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)). Blocked on the open Marketing-vs-Growth Manager decision (see [product-bible/04-department-structure.md](../product-bible/04-department-structure.md#open-decision-marketing)).

## Participants

Owner → Secretary Mali → Department Router → Marketing Manager → (Content Worker, once built) → Manager Review → Approval Flow → Secretary Mali → Owner

## Steps

1. Owner asks Secretary Mali for content (e.g. "write a blog post about our new feature"). → [Owner Request](owner-request.md)
2. [Department Routing](department-routing.md) resolves to Marketing.
3. [Task Assignment](task-assignment.md): Marketing Manager drafts directly (MVP) or assigns to a Content Worker (once built).
4. Draft produced using [Company Brain](../architecture/rag.md) knowledge (brand facts, prior content) as grounding context.
5. [Manager Review](manager-review.md): checked against [Company Memory](../architecture/company-memory.md) (brand voice/standing rules).
6. [Approval Flow](approval-flow.md): content is always Owner-approved before being considered "delivered" — Marketing output is external-facing by nature, so this Department defaults to requiring sign-off (see [approval-flow.md](approval-flow.md#which-categories-require-this)).
7. Delivered to Owner via Secretary Mali as a draft, never auto-published to any external channel.

## Why this is the first Task-producing workflow to build

See [ADR-006](../adr/ADR-006-marketing-first-strategy.md): highest frequency, lowest risk-per-mistake, fastest path to a demonstrably revenue-relevant workflow.
