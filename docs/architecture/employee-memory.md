# Architecture: Employee Memory

Business definition: [product-bible/16-memory-architecture.md](../product-bible/16-memory-architecture.md), [product-bible/14-ai-employee-lifecycle.md](../product-bible/14-ai-employee-lifecycle.md) ("Learns" stage).

## What it is

What one specific Employee has learned from doing its job for this Organization — past Task outcomes, corrections a Manager or Owner made, recurring preferences. Scoped to one `employee_id`, not shared across Employees (contrast with [Company Memory](company-memory.md), which is Organization-wide).

## Current implementation reality

Not implemented. No Employee besides Managers exists yet, and Managers do not currently write anything back after a Task completes.

## Target design

```
employee_memory (employee_id, tenant_id, task_id, summary, created_at)
```

Written once per completed Task (the "Learns" stage of the [AI Employee Lifecycle](../product-bible/14-ai-employee-lifecycle.md)), read back (most-recent-N, or semantically searched once volume justifies it) when the Employee receives a new, related Task.

## MVP write strategy

Start with a plain append of a short outcome summary per Task — no summarization/compression step. Only add retrieval-by-relevance (rather than most-recent-N) once an Employee has enough history that recency alone stops being a good signal. Do not build a vector-searchable Employee Memory store speculatively (avoid over-engineering) — reuse the same [semantic search](knowledge-engine.md) infrastructure if/when that becomes necessary, rather than building a parallel one.

## Relationship to Customer Memory

Employee Memory is about the Employee getting better at its job in general for this Organization. [Customer Memory](../product-bible/16-memory-architecture.md) (today: `message_summary`/`session_summary`) is about a specific end-customer of the Owner's business. An Employee may read both when relevant, but they are written and scoped independently.
