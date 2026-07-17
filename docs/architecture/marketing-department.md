# Architecture: Marketing Department

Business definition: [product-bible/04-department-structure.md](../product-bible/04-department-structure.md), [ADR-006](../adr/ADR-006-marketing-first-strategy.md).

## Status: Manager resolved, Core Architecture + Router wiring + Manager Analysis complete (Milestones 1–3)

Growth was relabeled to Marketing: Khaohom's `managers.role` is now `Marketing Manager` (`scripts/sql/2026-07-15-seed-marketing-department.sql`, applied). This was the blocking decision from [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md) risk #1 — resolved.

## Current shape

```
Marketing Department
  Manager: Khaohom (managers.role = 'Marketing Manager')
    Core Team: Khaohom alone (no Worker Employee yet — Manager handles Tasks directly,
               matching workflows/task-assignment.md's documented MVP shape, not a stub)
```

No new `departments`/`teams` rows were created — Department is still collapsed into `managers.role`, consistent with [Database Design — Departments & Teams](../database/02-departments-and-teams.md), which defers that schema until a second Employee joins a Department. Marketing does not yet have one.

## Reachability

Marketing is now a real, selectable candidate in the [Department Router](department-router.md)'s confidence-based classification — `deriveDepartmentName("Marketing Manager")` → `"Marketing"`. A work request classified as Marketing with sufficient confidence resolves to `managerId` = Khaohom's `managers.id`.

## First workflow to support

[Marketing Workflow](../workflows/marketing-workflow.md): Owner asks Secretary Mali for content → Department Router routes to Marketing → Khaohom drafts directly (no Worker yet) → [Manager Review](manager-review.md) → delivered to Owner as a draft for approval (never auto-published).

Phase 3 ("Secretary Integration") wired the Router into the live `POST /api/secretary-mali/chat` endpoint — **not** `company-brain/chat` as originally planned; see the correction note in [architecture/secretary-mali.md](secretary-mali.md). A confidently-routed Marketing request now creates a real Task assigned to Khaohom and Secretary Mali acknowledges it.

Milestone 3 (part of Phase 4, Manager-only slice) added Khaohom's Manager Analysis: the same request flow now also classifies the Task, estimates complexity (`simple`/`medium`/`complex`), and produces an execution plan, all stored on `tasks.manager_analysis` (see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md#milestone-log) and [database/04-tasks-and-workflows.md](../database/04-tasks-and-workflows.md)). Everything past that — Khaohom actually drafting, Manager Review, Approval Flow, Worker assignment — remains undesigned-in-code, out of scope for Milestone 3.

## Why Marketing first

See [ADR-006](../adr/ADR-006-marketing-first-strategy.md): content drafting is the highest-frequency, lowest-risk-per-mistake task an Owner delegates, making it the fastest path to a demonstrably revenue-relevant workflow (Revenue First).
