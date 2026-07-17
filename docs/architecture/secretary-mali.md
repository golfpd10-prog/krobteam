# Architecture: Secretary Mali

Business definition: [product-bible/01-product-vision.md](../product-bible/01-product-vision.md), [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md). This document covers how Secretary Mali is actually built.

## Correction (Phase 3, 2026-07-15): this doc previously named the wrong endpoint

Every previous revision of this document (and [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md), and [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)) described `POST /api/company-brain/chat` as "Secretary Mali's current, unbranded implementation." That was true when originally written, but the code has since diverged and nobody updated these docs:

- **`POST /api/secretary-mali/chat`** (`src/app/api/secretary-mali/chat/route.ts`) is the endpoint the actual `/secretary-mali` page calls (see the "Secretary Mali" sidebar nav item, `src/components/secretary-mali/SecretaryMaliChat.tsx`). It has its own มะลิ-branded system prompt and a structured-output schema (`intent`, `suggestedManager`, `suggestedAction`, `requiresApproval`, `summary`) that `company-brain/chat` does not have.
- **`POST /api/company-brain/chat`** is now called only by the separate **Knowledge Assistant** feature (`src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx`), a generic RAG search tool, not the Owner-facing Secretary Mali conversation.

This means two conversational-shaped endpoints exist side by side, which is itself a violation of the "one interface" decision in ADR-005 — see the amendment note in that ADR. It predates this milestone; it was not introduced by Phase 3, only discovered during it.

**Phase 3 (this milestone) wires the Department Router into `/api/secretary-mali/chat`**, since that is the endpoint actually reachable by the Owner. `company-brain/chat` was left untouched.

## What exists today

`POST /api/secretary-mali/chat`:

1. Accepts `{ question, tenantId, knowledgeBaseId, topK, sessionId }`.
2. Resolves/creates a `sessions` row, loads up to `HISTORY_LIMIT` (10) prior turns from `message_logs`.
3. Builds a retrieval query from the last 3 owner turns + current question.
4. Calls [Semantic Search](knowledge-engine.md) against the given Knowledge Base.
5. Builds a bounded knowledge context (`MAX_CONTEXT_CHARACTERS` = 30000) with numbered citations.
6. Calls the LLM (`gpt-4.1-mini` default, overridable via `SECRETARY_MALI_MODEL`) with a system prompt constraining it to cite only Retrieved Knowledge, and classifies the message's `intent` (`question`, `task_request`, `approval_request`, `scheduling`, `escalation`, `information_request`, `other`) as part of the same structured-output call.
7. **If `intent === "task_request"`** (added Phase 3): calls the [Department Router](department-router.md) with the raw Owner message.
   - `status: "routed"` → creates a Task (`source = 'secretary_mali'`, `manager_id` = the routed manager, `status = 'open'`) inside the same DB transaction as the rest of the turn, and replaces the answer with a Mali-voiced acknowledgement naming the Department and Manager. RAG citations are suppressed for this branch (they were retrieved against the request text, not relevant to a routing receipt).
   - `status: "needs_clarification"` → no Task is created; the Router's `clarifyingQuestion` is relayed as Mali's answer verbatim. RAG citations are suppressed here too.
8. Persists the turn (using the possibly-overridden answer from step 7) and the session context, returns the answer with citations + token usage + `taskCreated` (`{ id, title } | null`).

## Target shape

```
Owner message
     │
     ▼
Secretary Mali ── is this a knowledge question? ──► Company Brain (RAG) ──► cited answer
     │
     └── is this a work request? ──► Department Router ──► Task created ──► receipt to Owner
                                                        └─► needs_clarification ──► question to Owner
```

This is now implemented as described above. The `intent` classification (already built for the existing structured-output schema) is what decides which branch of the diagram a message takes — it runs first, and only `task_request` messages reach the Department Router.

## What is not yet built

- **Content Strategist / Content Writer / Publisher**, task decomposition, worker assignment, Manager Review, and Approval Flow are all still undesigned-in-code — Phase 3 only creates the Task and stops (see [Marketing Department](marketing-department.md)).
- Summarizing a *completed* Task's result back to the Owner (the fourth bullet of Secretary Mali's target responsibilities) is not built — there is no code path today that notifies a session when a Task transitions to `done`.
- The two-endpoint drift from ADR-005 (see above) is unresolved; unifying `company-brain/chat` and `secretary-mali/chat` is out of scope for this milestone.

## Why one endpoint, one Employee

See [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md) and its amendment note. Splitting Secretary Mali's job across multiple Owner-facing endpoints would break the "one interface" promise in [Product Vision](../product-bible/01-product-vision.md) — which is exactly what has happened in practice and needs to be resolved, not exactly what this milestone fixes.
