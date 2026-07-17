# Workflow: Approval Flow

Status: **Designed, not implemented**. The escalation of [Manager Review](manager-review.md) to the Owner for high-stakes Task categories.

## Participants

Manager → Owner (via Secretary Mali)

## Steps

1. Manager Review determines the Task category requires Owner sign-off (e.g. anything sent externally on the Owner's behalf, anything touching money — see [product-bible/04-department-structure.md](../product-bible/04-department-structure.md) Accounting context).
2. Secretary Mali presents the drafted result to the Owner for explicit approval, not silent auto-delivery.
3. Owner approves → Task proceeds to Delivered. Owner requests changes → Task returns to Working (a [Retry](../product-bible/15-task-lifecycle.md#future-expansion-explicitly-deferred-not-designed-now), not yet designed) with the Owner's feedback attached.

## Which categories require this

Not yet enumerated per Department — this is a product decision to make per-Department as each is built (e.g. Marketing content is likely always Owner-approved before publishing; internal-only Accounting summaries may not require Owner approval). Track per-Department approval requirements alongside each Department's build, not as a single global rule invented now.
