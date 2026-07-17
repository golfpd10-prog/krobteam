# Goblin Foundation v1 — Final Review

This is the closing review of the Foundation freeze: what's now permanently documented, the implementation order that follows from it, and the risks/gaps that must be seen before coding starts.

**2026-07-15 update**: Owner approved Foundation v1. Risks #1 and #7 (below) were the two items blocking Phase 2 and are now resolved. Milestone 1 — Marketing Department Core Architecture —, Milestone 2 — Secretary Mali Integration (Phase 3) —, and Milestone 3 — Marketing Manager Workflow (Phase 4, Manager-only slice) — are all complete: see [Milestone Log](#milestone-log) at the bottom of this document.

## What this freeze actually accomplished

- One vocabulary (Organization/Department/Team/Employee/Capability/Task/Workflow) used identically across 60 documents.
- Every "designed, not built" concept is traced back to what already runs in code today (`tenants`, `managers`, `tasks`, the knowledge/RAG pipeline) — nothing invents a parallel fiction disconnected from the real codebase.
- Every future addition (new Department, new Capability, new Employee) is stated to be a **data change**, never a schema change — this is the actual test of whether the Foundation is "stable enough that implementation is execution, not architecture discussion."

## Implementation roadmap

```
Phase 1 — Foundation                 (this milestone — complete)
      ↓
Phase 2 — Marketing Department       (complete — Milestone 1)
      ↓
Phase 3 — Secretary Integration      (complete — Milestone 2: work-request branch wired
                                       into /api/secretary-mali/chat)
      ↓
Phase 4 — Content Workflow           (Marketing Workflow end-to-end, incl. Approval Flow)
      ↓
Phase 5 — Manager Review             (formalized as its own step, not collapsed into 'in_progress')
      ↓
Phase 6 — Provider Layer             (consolidate call sites behind Provider Router)
      ↓
Phase 7 — Future Teams               (Accounting, Sales, HR, Development per product-bible/18-future-roadmap.md)
```

This sequencing matches [product-bible/02-company-philosophy.md](product-bible/02-company-philosophy.md) (Revenue First, MVP First, Execution First): Marketing is the fastest path to a demonstrable, sellable workflow ([ADR-006](adr/ADR-006-marketing-first-strategy.md)), and infrastructure hardening (Provider Layer consolidation) is deliberately sequenced *after* the first real workflow proves the model, not before.

## Risks and open decisions (must be seen before coding starts)

### 1. ~~Marketing has no seeded Manager~~ — RESOLVED 2026-07-15
Owner decided: Growth relabeled to Marketing. Khaohom's `managers.role` is now `Marketing Manager` (`scripts/sql/2026-07-15-seed-marketing-department.sql`, applied to the live database). See [product-bible/04-department-structure.md](product-bible/04-department-structure.md#resolved-marketing).

### 2. No authentication layer
`tenantId` is currently accepted from the request body/params rather than resolved from an authenticated session (see [api/01-authentication-and-tenant-boundaries.md](api/01-authentication-and-tenant-boundaries.md)). This is the single highest-priority security gap — every tenant-isolation guarantee in this Foundation assumes a trusted caller, which isn't true yet.

### 3. No database-level tenant isolation (no RLS)
Tenant boundary is enforced entirely by application-level `WHERE tenant_id = ...` discipline (see [architecture/organization-model.md](architecture/organization-model.md)). One missed predicate in a new route is a real cross-tenant leak. Worth a lint rule or code-review checklist item even before RLS is adopted.

### 4. Database credentials committed in plaintext
`docker-compose.yml` contains a literal `DB_PASSWORD`. Should move to an uncommitted env file/secret store (see [runbooks/docker-operations.md](runbooks/docker-operations.md)).

### 5. Shared database with n8n, no isolation
`n8n-postgres` / database `n8n` serves both this application and n8n. Backup, restore, and migration all carry cross-system blast radius (see [runbooks/backup.md](runbooks/backup.md), [restore.md](runbooks/restore.md)). No automated backup job exists today.

### 6. No monitoring, alerting, or health checks
`docker compose ps` cannot detect an app-level crash loop; there's no structured error tracking (see [runbooks/incident-response.md](runbooks/incident-response.md)). Acceptable at current scale; will not be acceptable once real customers depend on Secretary Mali being available.

### 7. ~~Ambiguous Department-routing fallback is undesigned~~ — RESOLVED 2026-07-15
Owner decided: confidence-based routing, clarify rather than guess. Implemented in `src/lib/department-router.ts` — routes only when a Department is matched with confidence ≥ 0.6; otherwise returns a clarifying question for Secretary Mali to relay to the Owner. See [architecture/department-router.md](architecture/department-router.md).

### 8. Three divergent RAG/chat pipelines, and a live ADR-005 violation — UPDATED 2026-07-15
Originally filed as "two divergent RAG pipelines" (`company-brain/chat` and `knowledge-assistant`). During Milestone 2 it was discovered that `company-brain/chat` is now the Knowledge Assistant's backend (same thing, not two), and a **separate** `POST /api/secretary-mali/chat` endpoint had been built at some point with its own near-identical retrieval/history logic plus its own structured-output schema — undocumented, and never reconciled with [ADR-005](adr/ADR-005-secretary-mali-single-interface.md)'s "Secretary Mali is the only conversational Employee" decision. In practice there are now two Owner-facing conversational endpoints (`secretary-mali/chat` for the real Secretary Mali page, `company-brain/chat` for Knowledge Assistant), which is exactly what ADR-005 said not to build. See the amendment note on ADR-005 and the correction note in [architecture/secretary-mali.md](architecture/secretary-mali.md). Milestone 2 did not fix this — it wired the Department Router into the endpoint that is actually live (`secretary-mali/chat`) and left the drift itself for a follow-up.

### 9. No cost/rate controls on the OpenAI dependency
Nothing in the current architecture bounds spend per Organization or per Owner. Once Task-producing workflows (Marketing) go live and can be triggered repeatedly, this becomes a real revenue-risk, not just a technical one — worth a usage cap or alert before Phase 4 ships broadly.

### 10. No data retention/deletion policy
Conversation, Customer, and (once built) Employee Memory accumulate indefinitely with no documented retention or Owner-initiated deletion path. Not urgent for an MVP, but should be decided before any Organization's data volume makes ad hoc deletion risky.

## Missing concepts worth naming (not gaps in this Foundation — deliberately out of scope, flagged so they aren't forgotten)

- Retry, Escalation, SLA, and failure handling in the Task Lifecycle ([product-bible/15-task-lifecycle.md](product-bible/15-task-lifecycle.md#future-expansion-explicitly-deferred-not-designed-now)).
- Per-Department Owner-approval requirements ([workflows/approval-flow.md](workflows/approval-flow.md#which-categories-require-this)).
- Multi-user Organizations (Enterprise phase) — today's model assumes one Owner per Organization.

## Bottom line

The Foundation is stable enough to start Phase 2 execution. Risks #1 and #7 blocked Phase 2 directly and are now resolved (see Milestone Log below); #2–#6 are pre-existing operational debt that should be prioritized alongside — not blocking — Phase 2, given current single-tenant-demo scale; #8–#10 are hygiene items to schedule, not blockers.

## Milestone Log

### Milestone 1 — Marketing Department Core Architecture (in progress, started 2026-07-15)

Scope: make Marketing a real, routable Department without over-building — no `departments`/`teams` schema yet (deferred per [docs/database/02-departments-and-teams.md](database/02-departments-and-teams.md) until a second Employee joins a Department).

Delivered:
1. **Seed**: Khaohom's `managers.role` → `Marketing Manager` (`scripts/sql/2026-07-15-seed-marketing-department.sql`, applied). Marketing Core Team = Khaohom alone (MVP shape, matches [workflows/task-assignment.md](workflows/task-assignment.md)).
2. **Confidence-based Department Router**: `src/lib/department-router.ts`, `routeDepartmentRequest({ tenantId, requestText })`. Routes only on a matched Department at confidence ≥ 0.6; otherwise returns a clarifying question. Never guesses. See [architecture/department-router.md](architecture/department-router.md).

Not in scope for this milestone (tracked for Phase 3 — Secretary Integration):
- Wiring the Router into the live Secretary Mali endpoint.
- Creating a Task from a `"routed"` result.
- Any `departments`/`teams` schema.

### Milestone 2 — Secretary Mali Integration (Phase 3, complete 2026-07-15)

Scope: connect the verified Department Router to the live Secretary Mali request flow — Owner → Secretary Mali → Department Router → Marketing Department → Task Creation → Khaohom, or Owner → Secretary Mali → Clarifying Question → Owner. No Content Strategist/Writer/Publisher, no task decomposition, no Manager Review, no new departments/teams schema.

Delivered:
1. **Endpoint correction**: the Router was wired into `POST /api/secretary-mali/chat` (`src/app/api/secretary-mali/chat/route.ts`), not `company-brain/chat` as this doc and [ADR-005](adr/ADR-005-secretary-mali-single-interface.md) previously said — `secretary-mali/chat` is the endpoint the live `/secretary-mali` page actually calls. See risk #8 above and the correction note in [architecture/secretary-mali.md](architecture/secretary-mali.md).
2. **Routing branch**: when the endpoint's existing intent classification returns `task_request`, `routeDepartmentRequest()` is called with the raw Owner message.
   - `"routed"` → a Task row is inserted (`tenant_id`, `title` = a short excerpt of the Owner's request, `description` = the full original request + routed department + assigned manager + router confidence/reasoning, `manager_id` = the routed manager, `source = 'secretary_mali'`, `status = 'open'`) inside the same DB transaction as the rest of the conversational turn, and Secretary Mali's reply is replaced with a routing acknowledgement naming the Department and Manager.
   - `"needs_clarification"` → no Task is created; the Router's `clarifyingQuestion` is relayed as Secretary Mali's reply verbatim.
3. **Frontend**: `SecretaryMaliChat.tsx` now reads `taskCreated` off the chat response and shows the existing "✓ สร้างงานแล้ว" confirmation immediately, instead of requiring the Owner to click the pre-existing manual "Create Task from this" button (which remains available, unchanged, for `needs_clarification` turns as an Owner-initiated override — it was not part of this milestone's scope to remove).
4. Existing RAG/citations, session/history, and the manual task-draft flow are unchanged for every other `intent` value.

Not in scope for this milestone (tracked for Phase 4+):
- Khaohom actually drafting content, Manager Review, Approval Flow, Content Strategist/Writer/Publisher, Worker assignment.
- Reconciling the two-endpoint drift from ADR-005 (risk #8).
- Any `departments`/`teams` schema change.

### Milestone 3 — Marketing Manager Workflow (Phase 4, Manager-only slice, complete 2026-07-15)

Scope: turn Khaohom from a routed Task destination into an active Manager who analyzes an assigned Task and returns a structured Manager Analysis + Execution Plan (Task Breakdown). Explicitly Manager-only: no worker assignment, task decomposition to actual Employees, Manager Review, or new Department/Team schema (all still tracked for the rest of Phase 4 / Phase 5).

Delivered:
1. **Additive column**: `tasks.manager_analysis JSONB` (`scripts/sql/2026-07-15-add-marketing-manager-analysis.sql`, applied) -- no new table, consistent with [database/04-tasks-and-workflows.md](database/04-tasks-and-workflows.md)'s "Workflow has no table" principle and the existing `sessions.memory`/`sessions.context` JSONB precedent. Column comment updated in place (`scripts/sql/2026-07-15-update-marketing-manager-analysis-comment.sql`) when the stored shape was reworked below -- no data/type migration needed, since JSONB was already flexible enough.
2. **Marketing Manager module**: `src/lib/marketing-manager.ts`, `runMarketingManagerAnalysis({ requestText })` -- structured-output OpenAI call returning `{ managerAnalysis: { objective, goal, targetAudience, complexity, reasoning }, executionPlan: [{ step, title, purpose }] }` -- and `saveMarketingManagerAnalysis(client, taskId, managerId, managerName, plan)` (persists onto the Task row and advances `status` from `open` to `in_progress` if not already past it).
3. **Wiring**: `POST /api/secretary-mali/chat` runs the analysis immediately after a `"routed"` Task lands in Marketing (gated on `departmentRouting.department === "Marketing"` specifically, not every Manager, so no other Department is silently given a workflow it was never designed for). Analysis failure is caught and logged, not fatal -- Task creation and the Owner-facing chat turn are unaffected.
4. `executionPlan` step titles (e.g. Research, Strategy, Content Plan, Writing, Review, Publish) are written to be compatible with future Content Strategist/Writer/Publisher/Image Team/Video Team roles, but no Employee or role is ever named or assigned -- Marketing's Core Team is still Khaohom alone (see [architecture/marketing-department.md](architecture/marketing-department.md)).

Verified against the live database with the three example requests from the Milestone spec: `"ช่วยเขียนโพสต์เปิดตัวสินค้า"` → complexity simple, 3-step plan; `"ช่วยวางแผนคอนเทนต์ 30 วัน"` → complexity medium, 4-step plan; `"ช่วยสร้างแคมเปญเปิดตัวสินค้าใหม่"` → complexity complex, 5-step plan (Research → Strategy → Content Creation → Execution/Publishing → Monitoring).

Not in scope for this milestone (tracked for the rest of Phase 4 / Phase 5+):
- Worker assignment, task decomposition to actual Employees, Content Strategist/Writer/Publisher.
- Manager Review, Approval Flow.
- Any `departments`/`teams` schema change.
