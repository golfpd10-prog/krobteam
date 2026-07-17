# Workflow: Task Assignment

Status: **Partially implemented** (Manager assignment only; no Worker layer yet). Mechanics: [architecture/task-routing.md](../architecture/task-routing.md), [architecture/task-engine.md](../architecture/task-engine.md).

## Participants

Manager → Worker (or Manager alone, today)

## Steps

1. Task arrives at a Manager (`manager_id` set by [Department Routing](department-routing.md)), `status = 'open'`.
2. Manager evaluates whether a Worker Employee on their Core/Specialist Team has the required Capability.
   - Yes → Task assigned to that Worker.
   - No (or no Worker exists, as today) → Manager handles it directly.
3. Task status moves to `in_progress` ("Working" in the full [Task Lifecycle](../product-bible/15-task-lifecycle.md)).
4. On completion, the Task proceeds to [Manager Review](manager-review.md).

## Today's implementation

No Worker role exists, so step 2 always resolves to "Manager handles it directly." This is a valid, complete implementation of this workflow for the current product stage — not a stub. Introducing Workers means implementing the branch, not redesigning the workflow.
