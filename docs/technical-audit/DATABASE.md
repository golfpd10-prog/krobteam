# Database

## Database type
- PostgreSQL via the `pg` Node.js client.
- Connection configured in `src/lib/db.ts` with environment variables `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.

## Schema management
- No migration framework is present.
- Schema changes are manual SQL scripts under `scripts/sql/`.
- `database/migrations/` contains historical migration files, but the codebase does not appear to execute them automatically.

## Key implemented tables
- `tenants`: organization records, referenced by `tenant_id` everywhere.
- `managers`: current Employee layer in `scripts/sql/2026-07-14-tasks-and-managers.sql`.
- `tasks`: implemented MVP task engine, associated with `managers` via `manager_id`.
- `users` / `user_sessions`: authentication/session storage used by `src/lib/auth-session.ts`.
- `knowledge_bases`, `knowledge_documents`, `knowledge_chunks`: knowledge base storage used by semantic search.
- `sessions`, `message_logs`: conversational session history referenced by `src/app/api/secretary-mali/chat/route.ts`.
- `ai_providers`, `ai_models`, `tenant_ai_provider_configs`, `ai_request_logs`: provider configuration and logging used by `src/lib/provider-router.ts`.

## Tables inferred by code only
- `sessions`, `message_logs`, `message_summary`, `session_summary` are inferred from route handlers and semantic search usage; no explicit schema file in `scripts/sql/` was found.
- `tenants` columns are inferred from usages in route handlers and docs.

## Database design status
- Implemented: tenant organization, managers, tasks, knowledge base ingestion, AI provider logs.
- Designed but not implemented: departments, teams, employees, employee_capabilities, employee_memory, company_memory, provider_config.

## Tenant isolation
- Tenant-boundary enforcement is application-level via `resolveAuthorizedTenantId()` and `assertTenantAccessible()` in `src/lib/owner-scope.ts`.
- `docs/database/01-organization-and-tenancy.md` documents that Row-Level Security is not currently used.
- Queries in API routes generally filter by `tenant_id`, but the system relies on developer discipline.

## Important SQL artifacts
- `scripts/sql/2026-07-14-tasks-and-managers.sql`: created `managers` and `tasks` tables.
- `scripts/sql/2026-07-15-seed-marketing-department.sql`: seed data for marketing manager.
- Many `database/migrations/*.sql` files add audit tables and feature-specific fields.

## Known database risks
- Shared database with n8n is documented in `docs/runbooks/backup.md` and `docs/runbooks/deployment.md`.
- Database credentials and shared instance risk are called out in `docs/FOUNDATION-REVIEW.md`.
- No automated migration or schema review tooling, raising risk for manual SQL changes.
