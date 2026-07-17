# Architecture: Task Engine

Business definition: [product-bible/15-task-lifecycle.md](../product-bible/15-task-lifecycle.md).

## What exists today

`tasks` table (`scripts/sql/2026-07-14-tasks-and-managers.sql`):

```sql
tasks (
  id, tenant_id, title, description,
  status  ∈ {open, in_progress, done, cancelled},
  manager_id → managers.id,
  source  ∈ {secretary_mali, manual},
  created_at, updated_at
)
```

This is the entire "engine" today: a row and a status enum. There is no code yet that transitions status automatically, no worker queue, no scheduler.

## Responsibilities of the Task Engine (target)

1. **Create** — insert a Task with the correct `tenant_id`, `source`, and initial `status = 'open'`.
2. **Transition** — enforce the legal state transitions of [Task Lifecycle](../product-bible/15-task-lifecycle.md), collapsed onto today's four-value `status` enum (see the mapping table in that doc).
3. **Notify** — when a Task reaches `done`, the requester (Secretary Mali, for `source = 'secretary_mali'`) is informed so it can relay the result to the Owner.

## What the Task Engine is not

Not a distributed job queue, not a cron scheduler, not a retry framework. Given current scale (single Postgres instance, synchronous request/response API routes), a Task's `Working` state is expected to be handled inline within the request that creates or assigns it, or via n8n automation (already part of the stack) for anything longer-running. Do not introduce a message queue (e.g. Redis/BullMQ) until a concrete workflow needs asynchronous execution beyond what n8n or a synchronous route can do — avoid over-engineering.

## Relationship to Workflow Engine

The Task Engine tracks the state of *one unit of work*. The [Workflow Engine](workflow-engine.md) tracks the *sequence of participants* (Secretary Mali → Department Router → Manager → Worker → Review) that acts on that Task. A Task has one lifecycle; a Workflow describes who touches it at each stage.
