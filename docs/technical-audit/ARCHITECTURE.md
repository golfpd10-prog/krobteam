# Architecture

## High-level architecture
- Frontend: Next.js App Router in `src/app`, rendering pages and calling internal API routes.
- Backend: server-side route handlers living within the same Next.js app under `src/app/api`.
- Database: PostgreSQL accessed through `src/lib/db.ts`.
- AI provider layer: `src/lib/provider-router.ts` handles provider selection and OpenAI requests.
- Domain modules: business logic is organized into `src/lib/*`.

## Architectural layers
1. Presentation/UI
   - `src/app` pages and UI components under `src/components`.
   - App shell with `MainLayout`, `Sidebar`, `Topbar`.
2. API surface
   - API routes in `src/app/api` grouped by feature.
   - Admin surfaces under `/api/app/*` and `/api/*` for tenants, tasks, approvals.
   - Conversational surfaces under `/api/secretary-mali/chat` and `/api/company-brain/chat`.
3. Business logic
   - `src/lib/department-router.ts` for Department routing.
   - `src/lib/semantic-search.ts` for hybrid search.
   - `src/lib/provider-router.ts` for AI provider requests and logging.
   - `src/lib/auth-session.ts` and `src/lib/owner-scope.ts` for authentication and tenant access.
4. Persistence
   - `src/lib/db.ts` connection pool.
   - SQL artifacts in `scripts/sql` and `database/migrations`.

## Key architectural decisions
- Single-page admin shell with explicit navigation and a shared layout.
- Tenant-aware query scoping applied in route handlers and helper modules.
- Department routing is confidence-based and rejects low-confidence LLM classification.
- AI calls are centralized through `provider-router.ts` and only OpenAI is active.
- Hybrid semantic search combines vector search and full-text search over `knowledge_chunks`.

## Known architecture issues
- Two conversational endpoints exist: `secretary-mali/chat` and `company-brain/chat`, which contradicts the single conversational interface aspiration.
- Some database design is documented but not implemented, including department/team/employee capability tables.
- No RLS or database-level tenant enforcement; tenant isolation is application-level only.
- OpenAI dependency and cost monitoring are partially implemented, but many provider adapters are placeholders.

## Component map
- `src/app/layout.tsx`: root app layout.
- `src/components/layout/MainLayout.tsx`: main admin shell.
- `src/components/secretary-mali/SecretaryMaliChat.tsx`: Owner-facing chat UI.
- `src/app/api/secretary-mali/chat/route.ts`: main Owner conversation endpoint.
- `src/lib/department-router.ts`: routes work requests to Departments.
- `src/lib/provider-router.ts`: provider selection, retries, and logging.
- `src/lib/semantic-search.ts`: in-tenant knowledge retrieval.

## Deployment and runtime
- Project uses Next.js scripts: `npm run dev`, `npm run build`, `npm start`.
- Config is minimal; runtime is Node.js via Next.js serverless route handlers.
- Environment variables include DB connection fields and `OPENAI_API_KEY`.
