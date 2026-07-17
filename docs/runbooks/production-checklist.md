# Runbook: Production Checklist

Run through before any production deploy or release, alongside [deployment.md](deployment.md).

## Before deploying

- [ ] CEO approval obtained for this production change (North Rule — non-negotiable).
- [ ] `.env.openai` present and valid on the target host.
- [ ] `n8n_default` external network exists and `n8n-postgres` is reachable.
- [ ] Any new SQL under `scripts/sql/` has been reviewed and tested against a non-production copy of the database (see [database-migration.md](database-migration.md)).
- [ ] A recent backup exists (see [backup.md](backup.md)) — confirm it's not stale before a schema change.
- [ ] `docs/database/*.md` status updated (Designed → Implemented) for anything shipped in this release, so documentation doesn't silently drift from reality.

## During deploy

- [ ] `docker compose build` completes without errors.
- [ ] `docker compose up -d` and `docker compose logs -f` show a clean startup.
- [ ] Smoke test: `GET /api/tenants` returns the expected tenant(s).
- [ ] Smoke test: one Secretary Mali conversation (`POST /api/company-brain/chat`) returns a grounded, cited answer.

## After deploy

- [ ] Monitor logs for the first 15 minutes for unhandled errors (no structured monitoring/alerting exists today — this is manual log-watching, a named gap, see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)).
- [ ] Confirm no cross-tenant data leakage in spot checks (query results for the demo tenant only contain that tenant's `tenant_id`).

## Revenue-First reminder

Do not block a revenue-relevant fix on unrelated polish — this checklist is a safety gate, not a scope-creep opportunity (see [product-bible/02-company-philosophy.md](../product-bible/02-company-philosophy.md)).
