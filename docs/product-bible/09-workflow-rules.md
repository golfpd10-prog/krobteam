# 09 — Workflow Rules

**Employees never work alone.** Every meaningful unit of work belongs to a named Workflow — a fixed sequence of steps across Secretary Mali, the Department Router, a Manager, and one or more Workers. Workflow is a first-class architectural concept, not an implementation detail of the UI. See [docs/workflows/](../workflows/).

## The rule

If a feature cannot be described as "step 1 → step 2 → step 3" across named participants, it is not ready to be built — the workflow must be designed first. This is why the [implementation sequence](../../CLAUDE.md) places Workflow Design before UI: **UI is only a representation of a workflow that already exists on paper.**

## Every workflow has

1. A **trigger** (e.g. Owner sends a message to Secretary Mali).
2. A **routing step** (Department Router decides which Department owns it).
3. An **assignment step** (Manager assigns a Worker, or handles it directly).
4. A **execution step** (the Task moves through the [Task Lifecycle](15-task-lifecycle.md)).
5. A **review step** ([Manager Review](../architecture/manager-review.md)).
6. A **delivery step** (result returned to the Owner via Secretary Mali).

## Why this matters commercially

A workflow-first company is auditable: the Owner can always ask "who did this, who reviewed it, and why." An agent-first company cannot answer that question. Accountability is the product's differentiator against generic chatbot tools — see [Product Vision](01-product-vision.md).
