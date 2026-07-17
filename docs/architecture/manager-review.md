# Architecture: Manager Review

Business definition: referenced throughout [product-bible/15-task-lifecycle.md](../product-bible/15-task-lifecycle.md) and [09-workflow-rules.md](../product-bible/09-workflow-rules.md). Workflow steps: [workflows/manager-review.md](../workflows/manager-review.md).

## Why review is architecturally mandatory

Per [Product Vision](../product-bible/01-product-vision.md), "real accountability" is one of Goblin AI's three core promises. A Task cannot move from `Working` to `Approved`/`Delivered` without passing through a Manager. This is enforced by the Task Lifecycle itself (see [Task Lifecycle](../product-bible/15-task-lifecycle.md)) having Review as a distinct, non-skippable state — not by application-level convention that can be silently bypassed.

## What review checks (target)

1. Does the output satisfy the original request?
2. Does it violate any Company Memory standing instruction (see [company-memory.md](company-memory.md))?
3. Does it require Owner sign-off (high-stakes categories — e.g. anything sent externally, anything touching money) before Delivered?

## MVP implementation

Given the current schema, "Review" is not yet a distinct `tasks.status` value — it is collapsed into `in_progress` (see the mapping table in [Task Lifecycle](../product-bible/15-task-lifecycle.md)). The first real implementation of Manager Review does not require a new status value: a Manager Employee can review before flipping status to `done`. Splitting `Review` into its own status is a schema change to make only once a workflow actually needs to distinguish "being worked" from "awaiting review" (e.g. for a dashboard view) — not before.

## Escalation to the Owner

Not designed in Foundation v1 (see [Task Lifecycle — future expansion](../product-bible/15-task-lifecycle.md#future-expansion-explicitly-deferred-not-designed-now)). When it is designed, it is an additional terminal step after Review, before Approved — never a bypass of Manager Review.
