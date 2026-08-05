# Implementation Roadmap

This roadmap is based on the current audit findings in `docs/technical-audit/` and the source-level evidence in the repo. Tenant isolation is the top priority.

## 1. Immediate security fixes

### Task 1: Enforce tenant scope from session only for Owner routes
- Priority: High
- Reason: Current owner-scoped routes still accept `tenantId` from request bodies, which is a direct cross-tenant attack vector.
- Files / modules:
  - `src/lib/owner-scope.ts`
  - `src/app/api/tasks/route.ts`
  - `src/app/api/secretary-mali/chat/route.ts`
  - `src/app/api/company-brain/chat/route.ts`
  - `src/app/api/auth/me/route.ts`
- Dependencies:
  - session lookup in `src/lib/auth-session.ts`
  - route validation and request body parsing patterns
- Risks:
  - Partial fix may leave non-owner routes still vulnerable.
  - Changes could break existing client behavior if the UI expects request-supplied tenant IDs.
- Acceptance criteria:
  - All Owner-facing routes resolve tenant identity from authenticated session only.
  - Any API route that still accepts `tenantId` for admin-style behavior distinguishes Owner vs Admin roles clearly.
  - No Owner route returns data for a tenant other than the session's tenant.
- How to test:
  - Unit test `resolveAuthorizedTenantId()` for owner vs admin flows.
  - Integration test with a valid Owner session and mismatched `tenantId` payload ensuring 403.
  - Smoke test `POST /api/tasks` and `/api/secretary-mali/chat` with a normal Owner session.
- Size: M

### Task 2: Tighten tenant access enforcement and audit missing cases
- Priority: High
- Reason: Tenant isolation is currently application-level only; the audit identifies several routes that may not fully enforce it.
- Files / modules:
  - `src/lib/owner-scope.ts`
  - `src/app/api/approvals/route.ts`
  - `src/app/api/tenants/route.ts`
  - `src/app/api/knowledge-bases/[id]/documents/route.ts`
  - `src/app/api/customers/route.ts`
- Dependencies:
  - `getCurrentUser()` and session cookie handling
  - route-specific resource lookups
- Risks:
  - Missing a route during the audit could leave a latent vulnerability.
  - Tightening enforcement may expose gaps in current API assumptions.
- Acceptance criteria:
  - All Owner-facing routes are reviewed and either use `resolveAuthorizedTenantId()` or `assertTenantAccessible()`.
  - There is an explicit owner/admin role decision matrix documented.
  - Any route that cannot enforce tenant scope is flagged and blocked.
- How to test:
  - Create tests for each Owner-facing route with valid and invalid tenant payloads.
  - Run end-to-end request scenarios for Owner session against multiple tenant contexts.
- Size: M

## 2. Short-term stabilization

### Task 3: Consolidate the conversational interface and clarify route responsibilities
- Priority: High
- Reason: The project currently carries documented endpoint drift between `POST /api/secretary-mali/chat` and `POST /api/company-brain/chat`.
- Files / modules:
  - `src/app/api/secretary-mali/chat/route.ts`
  - `src/app/api/company-brain/chat/route.ts`
  - `docs/architecture/secretary-mali.md`
  - `docs/api/00-overview.md`
- Dependencies:
  - UI components `src/components/secretary-mali/SecretaryMaliChat.tsx`
  - Knowledge Assistant client `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx`
- Risks:
  - Misalignment between UI and API behavior could create broken flows.
  - Consolidation without stakeholder review may cause feature regressions.
- Acceptance criteria:
  - The Owner-facing chat surface has one clearly documented endpoint.
  - Knowledge Assistant behavior is explicitly separated from Secretary Mali behavior in docs.
  - Any shared code or duplicate logic is annotated with role and responsibility.
- How to test:
  - Verify the Secretary Mali UI uses the intended endpoint.
  - Confirm Knowledge Assistant still returns correct citations and session state.
  - Review documentation for consistency with implementation.
- Size: M

### Task 4: Commit explicit schema definitions for inferred tables and missing persistence artifacts
- Priority: High
- Reason: The audit found `sessions`, `message_logs`, `message_summary`, and `session_summary` are referenced in code but not explicitly committed in SQL.
- Files / modules:
  - `scripts/sql/` + new SQL files as needed
  - `docs/database/00-overview.md`
  - `docs/database/01-organization-and-tenancy.md`
  - `src/app/api/secretary-mali/chat/route.ts`
  - `src/lib/semantic-search.ts`
- Dependencies:
  - existing DB schema and runtime expectations
  - migration review process
- Risks:
  - Schema may diverge from live DB if the committed SQL does not match production state.
  - Manual SQL creation carries human error.
- Acceptance criteria:
  - All inferred persistence tables referenced by code are represented by SQL scripts in `scripts/sql/`.
  - Documentation references the implemented schema rather than inferred columns alone.
  - A review checklist exists for any new SQL script.
- How to test:
  - Apply new scripts to a test database and verify routes using `sessions` and `message_logs` still work.
  - Run schema validation of inferred columns against the committed SQL.
- Size: M

### Task 5: Stabilize provider router and AI provider logging
- Priority: Medium
- Reason: Provider router supports multi-provider config, but only OpenAI is implemented, creating maintenance uncertainty.
- Files / modules:
  - `src/lib/provider-router.ts`
  - `src/lib/openai.ts`
  - `src/lib/semantic-search.ts`
  - `docs/architecture/provider-router.md`
- Dependencies:
  - existing AI request log tables: `ai_request_logs`
  - environment config `OPENAI_API_KEY`
- Risks:
  - Incomplete provider abstractions could hide actual failure modes in production.
  - Logging changes may impact monitoring if schemas are not properly aligned.
- Acceptance criteria:
  - Provider router behavior is documented and matches actual implementation.
  - OpenAI remains the active adapter, and placeholder providers are clearly marked as unavailable.
  - AI request logging continues to record provider, model, cost, and latency.
- How to test:
  - Execute `routeChatCompletion()` and `routeEmbeddings()` through unit tests and verify logs.
  - Validate that unsupported provider keys surface clear errors.
- Size: M

## 3. Medium-term architecture improvements

### Task 6: Adopt a safer database migration and schema review process
- Priority: Medium
- Reason: The codebase relies on manual SQL scripts and existing migration files are not automatically enforced.
- Files / modules:
  - `scripts/sql/`
  - `database/migrations/`
  - `docs/database/00-overview.md`
  - `docs/runbooks/database-migration.md`
- Dependencies:
  - database operational practices
  - reviewer signoff process
- Risks:
  - Introducing tooling without buy-in could make the repo harder to maintain.
  - Existing untracked schema changes may need reconciliation.
- Acceptance criteria:
  - There is a documented process for adding SQL scripts and applying them safely.
  - `scripts/sql/` remains the single source of truth for schema changes.
  - New scripts are reviewed against the live schema before deployment.
- How to test:
  - Run the documented process in a staging environment.
  - Confirm the process reproduces schema changes from `scripts/sql/` cleanly.
- Size: L

### Task 7: Implement database-level tenant isolation guard strategy
- Priority: Medium
- Reason: Application-level tenant scoping is insufficient for long-term security and scalability.
- Files / modules:
  - `src/lib/owner-scope.ts`
  - `src/lib/db.ts`
  - `docs/database/01-organization-and-tenancy.md`
  - `docs/FOUNDATION-REVIEW.md`
- Dependencies:
  - PostgreSQL policies/RLS capability
  - schema evolution work from Task 4
- Risks:
  - Changes to DB policies may break existing queries if not carefully scoped.
  - Requires coordination with current shared `n8n` database usage.
- Acceptance criteria:
  - A tenant isolation guard strategy is documented and verified.
  - Key tables use tenant predicates consistently.
  - If RLS is not adopted immediately, a hardened application-level checklist is in place.
- How to test:
  - Validate policy or guard rules with tenant-scoped test cases.
  - Run queries as different tenant roles to ensure isolation.
- Size: L

### Task 8: Formalize the department/team/employee data model for future workflows
- Priority: Medium
- Reason: The architecture documents additional organizational tables, but only `managers` and `tasks` are implemented.
- Files / modules:
  - `docs/database/02-departments-and-teams.md`
  - `docs/database/03-employees-and-capabilities.md`
  - `docs/architecture/department-router.md`
  - `src/lib/department-router.ts`
- Dependencies:
  - product/architecture alignment on department/team semantics
  - future workflow requirements such as Manager Review and worker assignment
- Risks:
  - Over-designing the data model too early could conflict with Foundation v1 philosophy.
  - Partial implementation without consumer code may create orphaned schema.
- Acceptance criteria:
  - The intended model is documented and mapped to actual code usage.
  - A phased implementation plan exists for adding departments/teams/employees.
  - Existing manager-based routing remains supported.
- How to test:
  - Review documentation against current `managers` and `tasks` schema.
  - Validate future SQL design proposals with example data flows.
- Size: M

## 4. Long-term scalability

### Task 9: Separate operational data and shared DB concerns
- Priority: Medium
- Reason: Shared `n8n-postgres` database is an operational risk for backups and restores.
- Files / modules:
  - `docs/runbooks/backup.md`
  - `docs/runbooks/deployment.md`
  - `docker-compose.yml`
- Dependencies:
  - infrastructure and deployment policy
  - possible new database instance or schema separation
- Risks:
  - Migrating away from a shared DB may require downtime or data migration.
  - Coordination with n8n operators is required.
- Acceptance criteria:
  - There is a documented path for isolating this app's database.
  - Backup and restore procedures explicitly treat shared DB risk.
  - No new feature assumes exclusive control of `n8n-postgres`.
- How to test:
  - Review restore runbook with a staging restore exercise.
  - Confirm backup process captures only intended application data where possible.
- Size: L

### Task 10: Complete AI workflow and memory subsystems for scale
- Priority: Medium
- Reason: Company memory, employee memory, and worker workflows are designed but not implemented.
- Files / modules:
  - `docs/database/06-memory.md`
  - `docs/architecture/company-memory.md`
  - `docs/architecture/employee-memory.md`
  - `src/lib/marketing-workflow.ts`
  - `src/lib/marketing-workflow-store.ts`
- Dependencies:
  - clear business requirements for memory and workflow behavior
  - data model stabilization from Task 8
- Risks:
  - Building memory systems without strong guardrails can increase cost and complexity.
  - Unclear ownership of memory state could cause stale or noisy context.
- Acceptance criteria:
  - A concrete design for company/employee memory is documented and mapped to code.
  - Workflow state and memory persistence are aligned with current task/approvals behavior.
  - Implementation plans include data retention and relevance filtering.
- How to test:
  - Validate sample memory read/write flows in a non-production environment.
  - Review end-to-end workflow from Owner request through task/approval and memory updates.
- Size: XL

### Task 11: Improve AI provider cost control and retry behavior
- Priority: Low
- Reason: The current provider router has retries and cost logging, but no clear spend controls.
- Files / modules:
  - `src/lib/provider-router.ts`
  - `docs/architecture/provider-router.md`
  - `docs/product-bible/08-provider-layer.md`
- Dependencies:
  - pricing data in `ai_models`
  - provider usage logging
- Risks:
  - Adding spend controls may interrupt existing AI workflows if thresholds are too aggressive.
  - Cost estimation depends on accurate model pricing metadata.
- Acceptance criteria:
  - Request logging includes cost estimates and provider retry information.
  - There is a documented approach for usage throttling or alerts.
  - AI failures due to cost controls are handled gracefully.
- How to test:
  - Simulate provider log writes and confirm cost fields populate.
  - Validate retry behavior under simulated provider errors.
- Size: M
