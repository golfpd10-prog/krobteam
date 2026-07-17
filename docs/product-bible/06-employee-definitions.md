# 06 — Employee Definitions

An **AI Employee** is a persistent, named worker inside an Organization with a role, a set of Capabilities, and accountability for the work it produces. It is not a prompt template and not a disposable agent instance — see [ADR-001](../adr/ADR-001-employees-not-agents.md) for why this distinction is load-bearing.

## Employee roles

- **Manager** — supervises a Department, receives Tasks routed to that Department, assigns them to Workers, performs [Manager Review](../architecture/manager-review.md), and reports results upward to Secretary Mali. Today's `managers` table is the Manager role, already implemented.
- **Worker** — does the actual task (writing, searching, calculating, drafting). Not yet implemented; anticipated by the schema (see [Database Design — Employees & Capabilities](../database/03-employees-and-capabilities.md)).
- **Secretary** — a singular, Organization-wide role, not a Department role. Exactly one per Organization: Secretary Mali. See [architecture/secretary-mali.md](../architecture/secretary-mali.md).

## What every Employee has

| Attribute | Meaning |
|---|---|
| Identity | Name + role, scoped to one Organization |
| Department / Team | Where it sits in the org chart |
| Capabilities | What it's allowed to do (see [07](07-capability-definitions.md)) |
| Prompt | Its persona and operating instructions |
| Memory | Its own Employee Memory (see [16](16-memory-architecture.md)) |
| Provider binding | Which AI provider/model it runs on (see [08](08-provider-layer.md)) |

## Why Employees, not Agents

"Agent" implies a general-purpose, user-configurable autonomous process. "Employee" implies a fixed role with a job description, a manager, and review — which matches how Owners already think about delegating work, and keeps the product surface (Departments, not a graph builder) from ballooning into a low-code agent platform. See [ADR-001](../adr/ADR-001-employees-not-agents.md) in full.
