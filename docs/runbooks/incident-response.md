# Runbook: Incident Response

## No formal on-call/alerting exists today

This runbook documents the manual process available now, and names the gaps rather than pretending a more mature process exists.

## Triage steps

1. **Check the app is up**: `docker compose ps`, `docker compose logs --tail=200 goblin-web-admin`.
2. **Check the shared database**: `docker exec n8n-postgres pg_isready -U n8n` — remember this database is shared with n8n; a database incident may originate from n8n's workload, not this application.
3. **Check the OpenAI dependency**: errors in `company-brain/chat` or `knowledge-assistant` responses referencing "OpenAI did not return an answer" indicate a provider-side issue — check OpenAI status, and confirm `OPENAI_API_KEY` hasn't expired/been revoked.
4. **Check for cross-tenant symptoms specifically**: if any report suggests one Organization saw another's data, treat this as the highest-severity class of incident — see the tenant-boundary rule in [product-bible/10-database-principles.md](../product-bible/10-database-principles.md). Halt the affected endpoint if necessary rather than leaving a suspected tenant leak live.

## Rollback

Follow [deployment.md](deployment.md#rollback) — redeploy the previous known-good commit. There is no automated canary/rollback; this is manual.

## Data incidents

Follow [restore.md](restore.md) only if data corruption/loss is confirmed — restoring is disruptive to both Goblin AI and n8n (shared database) and should not be the first response to an application-level bug that doesn't involve data loss.

## Post-incident

No formal postmortem template exists yet. At minimum: record what happened, what was affected (which Organization(s), which Department/workflow), and whether it was a tenant-boundary issue — feed tenant-boundary findings directly into the risk list in [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md).

## Explicitly deferred

Structured alerting (e.g. Sentry, uptime monitoring), on-call rotation, and SLA-driven incident severity levels are not designed here — build these when there's a real user base whose downtime has a measurable cost (Revenue First / MVP First), not before.
