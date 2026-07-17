# Goblin Product Bible

The Product Bible is the single source of truth for what Goblin AI *is* and *why* it exists as a business. It does not explain system internals (see [`docs/architecture/`](../architecture/)), persistence (see [`docs/database/`](../database/)), or decision history (see [`docs/adr/`](../adr/)). If a fact belongs in one of those, it is linked from here, not repeated.

## Chapters

| # | Chapter | Covers |
|---|---------|--------|
| 01 | [Product Vision](01-product-vision.md) | Why Goblin AI exists, who it serves |
| 02 | [Company Philosophy](02-company-philosophy.md) | Operating principles that govern every decision |
| 03 | [Organization Structure](03-organization-structure.md) | Organization → Department → Team → Employee |
| 04 | [Department Structure](04-department-structure.md) | What a Department is, current and planned departments |
| 05 | [Team Structure](05-team-structure.md) | Core Team vs Specialist Team |
| 06 | [Employee Definitions](06-employee-definitions.md) | What an AI Employee is, Manager vs Worker |
| 07 | [Capability Definitions](07-capability-definitions.md) | What a Capability is and how it's granted |
| 08 | [Provider Layer](08-provider-layer.md) | How Employees reach external AI/service providers |
| 09 | [Workflow Rules](09-workflow-rules.md) | Why workflow is first-class; employees never work alone |
| 10 | [Database Principles](10-database-principles.md) | Non-negotiable rules for persistence design |
| 11 | [API Principles](11-api-principles.md) | Non-negotiable rules for the public API surface |
| 12 | [UI Principles](12-ui-principles.md) | Non-negotiable rules for the admin frontend |
| 13 | [Naming Conventions](13-naming-conventions.md) | One vocabulary, enforced everywhere |
| 14 | [AI Employee Lifecycle](14-ai-employee-lifecycle.md) | Birth to ongoing learning of an Employee |
| 15 | [Task Lifecycle](15-task-lifecycle.md) | Every state a unit of work passes through |
| 16 | [Memory Architecture](16-memory-architecture.md) | The memory systems and their ownership |
| 17 | [RAG / Knowledge Architecture](17-rag-knowledge-architecture.md) | How knowledge becomes a grounded answer |
| 18 | [Future Roadmap](18-future-roadmap.md) | Long-term expansion phases |

## How to read this document set

- **Product Bible** = business meaning ("what is a Department, and why does it exist").
- **Architecture** = system design ("how does the Department Router pick an Employee").
- **Database** = persistence ("what table stores a Department").
- **API** = communication ("what endpoint lists Departments").
- **Workflow** = execution flow ("what happens, in order, when an Owner asks for a task").
- **ADR** = decision history ("why Departments exist as a concept at all").
- **Runbook** = operations ("how to back up the Department data").

Every concept has exactly one canonical home. When you're not sure where something belongs, it belongs in the most specific category that applies — never duplicated across two.
