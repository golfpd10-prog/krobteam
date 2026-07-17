# Database: Tasks & Workflows

Status: `tasks` **Implemented (MVP shape)**. Business definition: [product-bible/15-task-lifecycle.md](../product-bible/15-task-lifecycle.md), [09-workflow-rules.md](../product-bible/09-workflow-rules.md).

## `tasks` (Implemented today)

```sql
tasks (
  id, tenant_id, title, description,
  status ∈ {open, in_progress, done, cancelled},
  manager_id → managers.id,
  source ∈ {secretary_mali, manual},
  created_at, updated_at
)
```

## ER relationship

```
tenants (1) ──< tasks (many) >── (1) managers
```

Once `employees` exists (see [03-employees-and-capabilities.md](03-employees-and-capabilities.md)), this becomes:

```
tenants (1) ──< tasks (many) >── (1) employees
```

## Why `status` stays a 4-value enum in Foundation v1

The full [Task Lifecycle](../product-bible/15-task-lifecycle.md) has nine states; the current enum collapses them (`open` = Created/Routed/Assigned, `in_progress` = Working/Review, `done` = Approved/Delivered/Archived). Expanding the enum is deferred until a real workflow needs to distinguish, e.g., "Working" from "Review" in a query or UI view — not before (MVP First). Expanding is additive (`ALTER TYPE ... ADD VALUE` or migrating to a lookup table) and does not require redesigning `tasks`.

## Designed additive columns (not yet needed, named so they're not invented twice)

| Column | Purpose | Add when |
|---|---|---|
| `department_id` | Explicit Department Routing result | `departments` table exists (see [02](02-departments-and-teams.md)) |
| `reviewed_by_employee_id` | Who performed Manager Review | Review becomes its own workflow step in code |
| `retry_of_task_id` | Links a retry to its original Task | Retry is designed (see [product-bible/15](../product-bible/15-task-lifecycle.md#future-expansion-explicitly-deferred-not-designed-now)) |
| `sla_due_at` | SLA deadline | SLA is designed |

## Why Workflow itself has no table

A Workflow (per [ADR-007](../adr/ADR-007-workflow-first-philosophy.md)) is a fixed, code-defined sequence, not customer data — it has no runtime row to store. What *is* stored is the Task's current position within its Workflow, which is exactly `tasks.status`. Do not create a `workflows` table to describe something that lives in documentation and code, not in the database.
