# Workflow: Manager Review

Status: **Designed, not implemented as a distinct step**. Mechanics: [architecture/manager-review.md](../architecture/manager-review.md).

## Participants

Worker (or Manager) → Manager → (Owner, conditionally)

## Steps

1. Task output produced (end of [Task Assignment](task-assignment.md)'s "Working" state).
2. Manager checks: does the output satisfy the request, and does it violate any [Company Memory](../architecture/company-memory.md) standing instruction?
3. If the Task category requires Owner sign-off (external-facing content, anything involving money), proceed to [Approval Flow](approval-flow.md); otherwise Manager approval alone is sufficient.
4. Approved output proceeds to delivery (back to Secretary Mali, per [Owner Request](owner-request.md) step 4).

## Non-skippable

Per [product-bible/09-workflow-rules.md](../product-bible/09-workflow-rules.md), no Task reaches "Delivered" without passing through this step — this is enforced by the Task Lifecycle's state machine having Review as a required prior state to Approved, not by convention.
