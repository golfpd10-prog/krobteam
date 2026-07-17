# 15 — Task Lifecycle

Task lifecycle is one of the core concepts of Goblin AI. Every state a Task passes through:

```
Created
   ↓
Department Routed
   ↓
Manager Assigned
   ↓
Worker Assigned
   ↓
Working
   ↓
Review
   ↓
Approved
   ↓
Delivered
   ↓
Archived
```

## State meaning

| State | Meaning | Who acts |
|---|---|---|
| Created | Task exists, tied to an Organization, with a source (`secretary_mali` or `manual`) | Secretary Mali or Owner |
| Department Routed | Department Router determines which Department owns it | [Department Router](../architecture/department-router.md) |
| Manager Assigned | The Department's Manager takes ownership | Manager Employee |
| Worker Assigned | Manager assigns to a Worker, or works it directly | Manager Employee |
| Working | Task is being executed | Worker (or Manager) |
| Review | Manager checks the output | [Manager Review](../architecture/manager-review.md) |
| Approved | Manager (or Owner, for high-stakes tasks) signs off | Manager / Owner |
| Delivered | Result returned to the requester | [Task Assignment workflow](../workflows/task-assignment.md) |
| Archived | Task retained for history/memory, no longer active | [Task Engine](../architecture/task-engine.md) |

## Mapping to today's schema

The current `tasks.status` enum (`open`, `in_progress`, `done`, `cancelled`) is a **collapsed MVP projection** of this lifecycle, not a competing model:

| Full lifecycle state | Current `tasks.status` |
|---|---|
| Created, Department Routed, Manager Assigned | `open` |
| Worker Assigned, Working, Review | `in_progress` |
| Approved, Delivered, Archived | `done` |
| (any state, abandoned) | `cancelled` |

Foundation v1 keeps `status` as-is and does not expand the enum speculatively (MVP First). The full lifecycle above is the target the schema will grow toward *when a real need appears* — e.g. when Manager Review needs its own timestamp, not before.

## Future expansion (explicitly deferred, not designed now)

- **Retry** — re-entering Working after a failed Review.
- **Escalation** — Manager escalates to Owner when a Task exceeds its authority.
- **SLA** — time-bound expectations per Department/Task type.
- **Failure handling** — a terminal failed state distinct from `cancelled`.

These are named here so they are not forgotten and not reinvented differently later — see [Future Roadmap](18-future-roadmap.md). They are deliberately out of scope for Foundation v1's schema (avoid over-engineering).
