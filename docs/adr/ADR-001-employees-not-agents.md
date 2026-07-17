# ADR-001: Employees, not Agents

## Status

Accepted

## Context

The AI-tooling ecosystem defaults to calling any LLM-driven worker an "Agent" — a general-purpose, often user-configurable, autonomous process. Goblin AI needed a mental model an Owner (a non-technical business owner) could reason about without learning agent-framework concepts (graphs, tools, orchestrators).

## Decision

Every AI worker in Goblin AI is an **Employee**: it has a fixed role (Manager, Worker, or the singular Secretary role), belongs to a Department/Team, has a Manager who reviews its work, and is granted specific Capabilities rather than arbitrary tool access. The Owner delegates work the way they'd delegate to a real employee, not the way they'd configure an agent graph.

## Consequences

- The org chart (Organization → Department → Team → Employee) is fixed product structure. Owners cannot build a custom agent graph — see [product-bible/03-organization-structure.md](../product-bible/03-organization-structure.md).
- Every Employee's output is reviewable and attributable to a role, satisfying the "real accountability" promise in [product-bible/01-product-vision.md](../product-bible/01-product-vision.md).
- This rules out positioning Goblin AI as a general agent-building platform. That is an intentional scope limit, not a gap — see [product-bible/01-product-vision.md#what-goblin-ai-is-not](../product-bible/01-product-vision.md#what-goblin-ai-is-not).
- Vocabulary discipline is required everywhere (code, docs, UI copy) — see [product-bible/13-naming-conventions.md](../product-bible/13-naming-conventions.md).
