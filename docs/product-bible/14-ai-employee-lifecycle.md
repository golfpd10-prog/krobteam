# 14 — AI Employee Lifecycle

The complete lifecycle of an AI Employee, from creation to ongoing learning:

```
Employee Created
      ↓
Capabilities Assigned
      ↓
Prompt Loaded
      ↓
Knowledge Connected
      ↓
Memory Connected
      ↓
Receives Task
      ↓
Works
      ↓
Reviews
      ↓
Returns Result
      ↓
Learns
```

## Stage meaning

| Stage | What happens | Owning system |
|---|---|---|
| Employee Created | Row created: Organization, Department/Team, role, name | [Database — Employees & Capabilities](../database/03-employees-and-capabilities.md) |
| Capabilities Assigned | Capability grants attached | [Capability Layer](../architecture/capability-layer.md) |
| Prompt Loaded | Persona/system instructions loaded for the role | Employee record |
| Knowledge Connected | Bound to relevant Knowledge Base(s) | [RAG Architecture](17-rag-knowledge-architecture.md) |
| Memory Connected | Employee Memory scope initialized | [Memory Architecture](16-memory-architecture.md) |
| Receives Task | Task assigned by Manager or Department Router | [Task Lifecycle](15-task-lifecycle.md) |
| Works | Executes using Capabilities + Provider Layer | [Provider Router](../architecture/provider-router.md) |
| Reviews | Manager Review of the output | [Manager Review](../architecture/manager-review.md) |
| Returns Result | Delivered to requester (Manager, Secretary Mali, or Owner) | [Task Assignment workflow](../workflows/task-assignment.md) |
| Learns | Employee Memory updated with outcome | [Memory Update workflow](../workflows/memory-update.md) |

## Why "Learns" is a distinct final stage

Without an explicit learning stage, every Task is stateless and the Employee never improves for a specific Owner. Foundation v1 does not require a sophisticated learning algorithm — it requires that Employee Memory is *always* written to at the end of a Task, even if today that write is a simple append. See [Memory Architecture](16-memory-architecture.md).

## Not yet built

This lifecycle describes the target shape. Today only the Manager role and the Task creation stage exist in running code (`managers`, `tasks` tables). Capabilities, Knowledge Connected, Memory Connected, and Learns are Foundation-defined but not yet implemented — see [Future Roadmap](18-future-roadmap.md).
