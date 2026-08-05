# Technical Debt

## Known technical debt items
- Application-level tenant isolation is used instead of Postgres Row-Level Security. This is a security risk and requires discipline for every new query.
- Two conversational routes exist (`/api/secretary-mali/chat` and `/api/company-brain/chat`) despite the documented goal of a single Owner-facing interface.
- No migration framework: schema changes are manual SQL scripts, increasing human error risk.
- Shared database with n8n increases blast radius for schema changes and backups.
- AI provider adapters other than OpenAI are declared but not implemented.
- `docs/` architecture designs reference tables and features that are not yet implemented.
- Some route handlers accept `tenantId` from request bodies, which is a security risk in owner-scoped flows.

## Implementation debt
- `sessions`, `message_logs`, `message_summary`, `session_summary` schema is not explicitly committed in `scripts/sql` despite code usage.
- `ai_providers`/`ai_models` configuration appears supported by code but may not be seeded or documented for current deployment.
- `src/lib/semantic-search.ts` depends on `knowledge_chunks.embedding` and `knowledge_documents.internal_only`; schema details are required to safely evolve the knowledge layer.
- The Department Router trusts manager role names to derive department names, so naming inconsistencies can break routing.

## Product/architecture debt
- Marketing workflow and approval workflows are partially implemented, with many designed but not built components.
- Company memory and employee memory are designed but not implemented, leaving long-term learning features unrealized.
- The provider router is built around multi-provider support, but only OpenAI is active, making the abstraction heavier than current need.

## Operational debt
- No dedicated backup or migration tooling.
- OpenAI cost control and rate limiting are not fully addressed.
- Shared `n8n-postgres` database means backup and restore operations require cross-project coordination.

## Prioritization
1. Fix tenant boundary enforcement and avoid request-supplied `tenantId` in owner flows.
2. Consolidate the Owner-facing conversational interface to one route.
3. Commit missing schema definitions for sessions and message logs.
4. Harden provider logging and cost accounting.
5. Document or remove unimplemented provider adapters to reduce confusion.
