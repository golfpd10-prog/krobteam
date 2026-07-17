# Architecture: Workflow Engine

Business definition: [product-bible/09-workflow-rules.md](../product-bible/09-workflow-rules.md). Individual workflows are documented under [docs/workflows/](../workflows/); this document covers the shared mechanics behind all of them.

## What a Workflow is, mechanically

A Workflow is a fixed, named sequence of steps, each owned by one participant (Secretary Mali, Department Router, Manager, Worker), operating on one Task. It is not a customer-configurable graph (see [ADR-007](../adr/ADR-007-workflow-first-philosophy.md)) — the set of Workflows is fixed by Goblin AI, the same way the set of Departments is fixed.

## Relationship to the Task Engine

```
Workflow  = the ordered list of participants and steps
Task      = the stateful record that moves through those steps
```

A Workflow definition says "Owner Request → Department Routing → Manager Assigned → Working → Review → Approved → Delivered." The [Task Engine](task-engine.md) is what actually stores which step the specific Task is on right now (via `tasks.status`, collapsed per [Task Lifecycle](../product-bible/15-task-lifecycle.md)).

## Current implementation reality

There is no standalone "Workflow Engine" code today — the one implemented workflow ([Knowledge Retrieval](../workflows/knowledge-retrieval.md), via `company-brain/chat`) is a single synchronous route handler. That is correct for a workflow with no routing/assignment/review steps. A Workflow Engine becomes necessary code (rather than a documentation concept) only once a workflow has more than one asynchronous participant — e.g. [Task Assignment](../workflows/task-assignment.md), the first workflow that spans Secretary Mali → Department Router → Manager.

## Design guidance for when it's built

- One workflow definition = one document under `docs/workflows/` + one small module, not a generic workflow DSL/interpreter.
- Do not build a generic, data-driven workflow engine (configurable steps, conditional branching engine) until at least three real Workflows exist and show duplicated logic. Until then, each Workflow is implemented as straightforward sequential code — avoid over-engineering.
