# Workflow: Department Routing

Status: **Implemented and wired** (`src/lib/department-router.ts`, called from `POST /api/secretary-mali/chat`). Mechanics: [architecture/department-router.md](../architecture/department-router.md), [architecture/secretary-mali.md](../architecture/secretary-mali.md).

## Participants

Secretary Mali → Department Router → Manager (routed) **or** Secretary Mali → Owner (clarification)

## Steps

1. Secretary Mali's existing intent classification determines the Owner's message is a work request (`intent === "task_request"`) — see [Owner Request](owner-request.md). Only this branch reaches the Router; knowledge questions never do.
2. Department Router (`routeDepartmentRequest`) classifies the request against the Organization's existing Departments (derived from `managers.role`), with a confidence score.
3. **If confidently matched** (confidence ≥ 0.6 and the Department exists): Router returns `{ status: "routed", managerId, department, confidence, reasoning }`. Secretary Mali creates a Task against that Manager (`source = 'secretary_mali'`, `status = 'open'`) in the same DB transaction as the conversation turn, and replies with a routing acknowledgement naming the Department and Manager.
4. **If not confidently matched**: Router returns `{ status: "needs_clarification", candidates, clarifyingQuestion }`. Secretary Mali relays `clarifyingQuestion` to the Owner verbatim and **does not create a Task** until the Owner clarifies. This is the resolution to the previously open "ambiguity fallback" risk — clarify, never guess.
5. On clarification, the Owner's follow-up re-enters this workflow at step 1 with the added context (existing conversation history already flows into the intent classification and the Router's request text).

## Why clarification-first, not best-guess-with-a-warning

A best-guess Task silently routed to the wrong Department (e.g. an Accounting question misrouted to Marketing) produces wasted Manager time and an Owner who has to notice and correct it after the fact. Asking first costs one extra conversational turn and guarantees the Task never starts in the wrong place — a direct requirement from the Owner, not just a design preference.

## Downstream

A confidently-routed Task enters [Task Assignment](task-assignment.md) next.
