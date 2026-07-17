# ADR-003: Capability Layer

## Status

Accepted

## Context

Without an explicit permission model, "what can this Employee do" is only answered by reading its prompt — unenforceable, unauditable, and impossible to reason about as more Employees and Departments are added.

## Decision

Introduce **Capabilities** as named, grantable, data-level permissions (e.g. `semantic_search`, `draft_blog_post`) attached to individual Employees, checked before an Employee executes an action. See [architecture/capability-layer.md](../architecture/capability-layer.md).

## Consequences

- Capability grants are auditable and revocable independent of prompt edits.
- New behavior for an Employee is "grant a Capability," not "hope the prompt covers it."
- The catalog is an open, growing list (`TEXT` key), not a fixed enum, so new Capabilities are additive — see [product-bible/10-database-principles.md](../product-bible/10-database-principles.md) rule 5.
- Existing hardcoded behavior (Company Brain's RAG call, semantic search) is *not* required to be retrofitted into this model immediately — only new Employee behavior must go through it, avoiding a disruptive migration for its own sake.
