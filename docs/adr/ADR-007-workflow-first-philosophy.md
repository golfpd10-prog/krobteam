# ADR-007: Workflow-First Philosophy

## Status

Accepted

## Context

It is tempting to build a UI screen or an endpoint as soon as a feature is requested, without first defining who does what, in what order. This produces screens that get rebuilt the moment the real process becomes clear, and hides the fact that "an Employee just did something" with no defined review or delivery step.

## Decision

**No Task-producing feature ships until its Workflow is documented** under [docs/workflows/](../workflows/) as a named, ordered sequence of participants and steps. UI is built only as a representation of an already-documented Workflow — never the other way around. See [product-bible/09-workflow-rules.md](../product-bible/09-workflow-rules.md).

## Consequences

- The [implementation sequence](../FOUNDATION-REVIEW.md#implementation-roadmap) places Workflow Design before UI, permanently.
- Every Workflow document defines: trigger, routing step, assignment step, execution step, review step, delivery step (see [product-bible/09-workflow-rules.md](../product-bible/09-workflow-rules.md)).
- A Workflow is not a customer-configurable object — the set of Workflows is fixed by Goblin AI, same as Departments (see [ADR-001](ADR-001-employees-not-agents.md)). A generic, data-driven workflow engine is explicitly deferred until at least three real Workflows show duplicated logic (see [architecture/workflow-engine.md](../architecture/workflow-engine.md)).
