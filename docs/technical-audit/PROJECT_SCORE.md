# Project Score

## Category scores
| Category | Score | Rationale | Evidence |
|---|---|---|---|
| Architecture | 8/10 | Clear layered design and intentional domain modules, but practical endpoint drift weakens the single-interface goal. | `src/app/api/secretary-mali/chat/route.ts`, `src/app/api/company-brain/chat/route.ts`, `docs/architecture/secretary-mali.md` |
| Code Quality | 7/10 | Strong TypeScript use and explicit request validation, though patterns are duplicated across routes. | `src/app/api/auth/login/route.ts`, `src/lib/provider-router.ts`, `src/lib/semantic-search.ts` |
| Scalability | 6/10 | API and DB code are focused on current workload; explicit tenant filtering exists but the shared DB and manual SQL limit growth. | `src/lib/db.ts`, `src/lib/owner-scope.ts`, `docs/FOUNDATION-REVIEW.md` |
| Maintainability | 6/10 | Good docs and modular libs help, but manual migrations and incomplete schema artifacts create maintenance friction. | `scripts/sql/2026-07-14-tasks-and-managers.sql`, `database/migrations/`, `docs/database/00-overview.md` |
| UI | 7/10 | Consistent admin shell and navigation are present, with clear feature access, but app-level UX remains fragmented across chat tools. | `src/components/layout/Sidebar.tsx`, `src/components/secretary-mali/SecretaryMaliChat.tsx`, `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx` |
| UX | 6/10 | Owner-facing chat and dashboard experiences exist, but the separation of `Secretary Mali` and `Knowledge Assistant` risks confusion. | `src/app/secretary-mali/page.tsx`, `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx`, `docs/architecture/secretary-mali.md` |
| Security | 6/10 | Authentication and tenant scoping are implemented, but request-body tenant IDs and lack of DB-level tenant enforcement are risks. | `src/lib/auth-session.ts`, `src/lib/owner-scope.ts`, `src/app/api/tasks/route.ts` |
| Performance | 6/10 | Hybrid semantic search and provider retries are solid, but there is no obvious caching or query optimization beyond basic limits. | `src/lib/semantic-search.ts`, `src/lib/provider-router.ts` |
| Database | 6/10 | Core tables are implemented and documented, yet key tables are designed but not present and migrations are manual. | `scripts/sql/2026-07-14-tasks-and-managers.sql`, `docs/database/00-overview.md`, `src/lib/semantic-search.ts` |
| AI Integration | 7/10 | OpenAI-based workflows are wired through a provider router and semantic search, though only one provider is active. | `src/lib/provider-router.ts`, `src/lib/openai.ts`, `src/lib/department-router.ts` |

## Summary
The project is functional and well-scaffolded, with a solid architecture and AI integration. The main weaknesses are operational: manual schema management, shared database risk, endpoint drift, and a partially implemented data model.

## Key risks
- **Tenant isolation risk**: `tenantId` is accepted from request bodies in some routes, and there is no Postgres RLS. (`src/lib/owner-scope.ts`, `src/app/api/tasks/route.ts`)
- **Conversational endpoint drift**: two Owner-facing chat routes exist, contrary to the intended single conversational interface. (`src/app/api/secretary-mali/chat/route.ts`, `src/app/api/company-brain/chat/route.ts`)
- **Schema management risk**: no migration framework and missing explicit SQL for some inferred tables. (`scripts/sql/`, `docs/database/00-overview.md`)
- **Operational database risk**: shared `n8n-postgres` instance increases blast radius for backups and restores. (`docs/runbooks/backup.md`, `docs/runbooks/deployment.md`)
- **AI dependency concentration**: provider router supports multiple adapters, but only OpenAI is implemented. (`src/lib/provider-router.ts`, `src/lib/openai.ts`)

## Improvement priorities
1. Consolidate the Owner-facing conversational interface into a single endpoint.
2. Eliminate request-supplied `tenantId` from owner-scoped routes and enforce tenant scope from session only.
3. Commit explicit schema definitions for inferred tables and adopt a safer migration process.
4. Harden database tenant isolation, ideally with Postgres RLS or stronger DB-level guards.
5. Clarify and simplify the provider router by either fully implementing intended providers or narrowing the abstraction to current needs.
