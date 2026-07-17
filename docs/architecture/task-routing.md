# Architecture: Task Routing

This document covers the mechanics of moving a Task from creation to an assigned Employee. It complements [Department Router](department-router.md) (which Department) with the next step (which Employee within that Department).

## Two routing decisions, not one

1. **Department Routing** — which Department owns this? (see [department-router.md](department-router.md))
2. **Assignment Routing** — within that Department, which Employee (Manager or Worker) actually does it?

Today only decision 1 exists in practice, collapsed with assignment: the Task's `manager_id` is set directly, and the Manager *is* the assignee (no Worker layer yet). Decision 2 becomes meaningful once Worker Employees exist (see [product-bible/06-employee-definitions.md](../product-bible/06-employee-definitions.md)).

## Target assignment logic

```
Task (Department Routed, manager_id set)
        │
        ▼
Manager evaluates:
  - Does a Worker in my Department have the required Capability?
      yes → assign to Worker, Task → 'Worker Assigned'
      no  → Manager handles directly, Task → 'Working'
```

## Why assignment logic lives with the Manager, not a central engine

A Manager Employee owning its own assignment decision matches the "Employees, not Agents" org-chart model (see [ADR-001](../adr/ADR-001-employees-not-agents.md)) — a real manager decides who on their team does the work; a central dispatcher would re-centralize a decision that should be Department-local and keeps Department logic independently testable/extensible per Department.

## Failure/no-capacity path

Deferred (see [Task Lifecycle — future expansion](../product-bible/15-task-lifecycle.md#future-expansion-explicitly-deferred-not-designed-now)): Escalation and Retry are not designed in Foundation v1. A Manager with no eligible Worker today simply handles the Task itself — this is a safe, simple default that never requires a "no one available" state to exist yet.
