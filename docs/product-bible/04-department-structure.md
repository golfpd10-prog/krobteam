# 04 — Department Structure

A **Department** is a fixed functional area of the Organization (e.g. Marketing, Accounting, Sales, HR, Development). Departments are product structure, not customer configuration — an Owner cannot invent a new Department; Goblin AI ships them.

## What a Department owns

- A **Manager** Employee who supervises the Department and performs [Manager Review](../architecture/manager-review.md).
- Zero or more Worker Employees with Department-relevant [Capabilities](07-capability-definitions.md).
- The Tasks routed to it by the [Department Router](../architecture/department-router.md).

## Departments that exist today (seeded)

The `managers` table seeds a fixed roster against the demo Organization:

| Manager | Role |
|---|---|
| North | Development Manager |
| Tiger | Revenue Manager |
| Khaohom | **Marketing Manager** |
| May | Accounting Manager |

These are real, running Department Managers — not a mockup. Foundation v1 treats them as the first four Departments: **Development, Revenue, Marketing, Accounting**.

## Resolved: Marketing

The commercial roadmap ([18-future-roadmap.md](18-future-roadmap.md), [ADR-006](../adr/ADR-006-marketing-first-strategy.md)) names **Marketing** as the first department to build workflows for. Resolved by the Owner: **Growth is relabeled as Marketing**, not added as a separate fifth Department. Khaohom's `managers.role` was updated from `Growth Manager` to `Marketing Manager` (`scripts/sql/2026-07-15-seed-marketing-department.sql`) — additive, idempotent, no schema change. "Growth" no longer exists as a distinct Department name; Khaohom is Marketing.

## Marketing Core Team (Milestone 1)

Per [ADR-008](../adr/ADR-008-core-team-vs-specialist-team.md), every Department has exactly one Core Team. Marketing's Core Team, today, is Khaohom alone: no Worker Employee exists yet, so the Manager handles Tasks directly — this is the same valid MVP shape already documented in [workflows/task-assignment.md](../workflows/task-assignment.md), not a stub. A dedicated `teams` table is not introduced for this (see [Database Design — Departments & Teams](../database/02-departments-and-teams.md)); it remains deferred until a second Employee joins a Department.

## Future Departments

Sales, HR, and Development (as a customer-facing offering rather than an internal manager) are anticipated by the schema (see [Database Design](../database/02-departments-and-teams.md)) but not built. Adding a Department must never require a schema change — only a new row and a new Employee. If it requires a schema change, the schema is wrong.
