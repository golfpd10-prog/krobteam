# Workflow: Owner Request

The umbrella workflow every other workflow in this directory is a specialization of. Status: **partially implemented** (knowledge-question branch only).

## Participants

Owner → Secretary Mali → (Company Brain | Department Router) → …

## Steps

1. Owner sends a message to Secretary Mali (`POST /api/company-brain/chat`).
2. Secretary Mali classifies the message: **knowledge question** vs. **work request**.
   - Knowledge question → [Knowledge Retrieval](knowledge-retrieval.md) (implemented today).
   - Work request → [Department Routing](department-routing.md) → [Task Assignment](task-assignment.md) (not yet implemented).
3. Secretary Mali returns a response to the Owner: either a cited answer, or a Task receipt ("I've asked Marketing to draft this — I'll let you know when it's ready").
4. If a Task was created, its eventual completion re-enters this workflow at step 3 (Secretary Mali delivers the result) once [Manager Review](manager-review.md) and [Approval Flow](approval-flow.md) complete.

## Why classification happens inside Secretary Mali, not before her

Per [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md), the Owner never routes their own request — Secretary Mali is the only Employee making that call. See [architecture/secretary-mali.md](../architecture/secretary-mali.md).

## Current gap

The classification branch (step 2) does not exist in code yet — every message today is treated as a knowledge question. Building this branch is the first piece of Phase 2 of the implementation roadmap (see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)).
