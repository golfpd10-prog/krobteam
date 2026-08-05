# Current State

## Project overview
- Repository: `goblin-web-admin-frontend`
- Framework: Next.js 16.2.10 with React 19.2.4 and TypeScript 5.
- Purpose: Admin-facing web app for KrobTeam / Goblin AI, with tenant-aware AI workflows, knowledge base management, task routing, and publishing integrations.
- Runtime: Browser UI + server-side Next.js route handlers in `src/app/api`.

## Supported features
- Owner-facing dashboard and navigation shell via `src/app/layout.tsx` and `src/components/layout/*`.
- Conversational AI surfaces:
  - `POST /api/secretary-mali/chat` for Secretary Mali chat.
  - `POST /api/company-brain/chat` for Knowledge Assistant search.
- Knowledge base management:
  - `GET /api/knowledge-bases`
  - `POST /api/knowledge-bases/[id]/documents/upload`
  - `POST /api/knowledge-bases/search`
- Task management:
  - `POST /api/tasks`
  - `GET /api/tasks/[id]`
  - `PATCH /api/tasks/[id]/assign`
  - `PATCH /api/tasks/[id]/status`
- Approvals and approvals workflow endpoints under `src/app/api/approvals`.
- Authentication and session management:
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - `GET /api/auth/me`
  - email verification endpoints.
- Tenant and organization management via `GET /api/tenants`.
- Facebook publishing integration via `/api/app/publishing/facebook/*` routes.
- Studio asset creation and publishing workflows under `/api/app/studio/*`.
- Marketplace and product administration endpoints under `/api/app/marketplace/*`.

## Architecture snapshot
- Application is a monorepo-style Next.js frontend with server-side API routes and shared database logic.
- Backend uses PostgreSQL via `pg`, with a shared pool in `src/lib/db.ts`.
- OpenAI integration through `src/lib/provider-router.ts` and `src/lib/openai.ts`.
- Semantic search realized in `src/lib/semantic-search.ts` using vector + text hybrid search, filtered by tenant and knowledge base.
- Department routing implemented in `src/lib/department-router.ts`.

## Implementation gaps
- The system has two conversational-looking endpoints: `POST /api/secretary-mali/chat` and `POST /api/company-brain/chat`, and the docs note this is a known ADR drift.
- Many designed database tables are not implemented in SQL: `departments`, `teams`, `employees`, `employee_capabilities`, `company_memory`, `employee_memory`, `provider_config`.
- No database migration framework; schema changes are manual SQL scripts under `scripts/sql`.
- Tenant isolation is enforced in application code, not via Postgres RLS.
- OpenAI provider defaults are centralized in `provider-router.ts`, but only OpenAI is implemented.

## Current state summary
- Core admin UI and AI workflow features are implemented.
- The project combines admin CRUD, AI conversation, task routing, and publishing integrations in one Next.js app.
- Several architectural designs exist in `docs/` but are only partially implemented in the codebase.
