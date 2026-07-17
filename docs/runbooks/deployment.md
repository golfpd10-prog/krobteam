# Runbook: Deployment

## Current setup

- `Dockerfile`: Node 20 Alpine, `npm ci` → `npm run build` → `npm run start`, listens on port `3001`.
- `docker-compose.yml`: service `goblin-web-admin`, joins external network `n8n_default`, connects to `DB_HOST=n8n-postgres` (a **shared** Postgres instance also used by n8n, database `n8n`) — this is not a dedicated database, see [database-migration.md](database-migration.md).
- `docker-compose.override.yml`: injects `.env.openai` (OpenAI API key) — not committed, must exist on the deploy host.

## Steps

1. Confirm `.env.openai` exists on the target host with a valid `OPENAI_API_KEY` (and `OPENAI_CHAT_MODEL` if overriding the default).
2. Confirm the `n8n_default` external network already exists (`docker network ls`) — this compose file does not create it.
3. `docker compose build goblin-web-admin`
4. `docker compose up -d goblin-web-admin`
5. Verify: `docker compose logs -f goblin-web-admin` shows a clean Next.js start on port 3001; hit a known-good route (e.g. `/api/tenants`) to confirm DB connectivity.

## Production approval

Per [product-bible North Rules](../../.north/project-context.md): **production deployment requires CEO approval.** This runbook does not grant authorization to deploy — confirm approval before running step 4 against production.

## Rollback

No blue/green or versioned-image strategy is in place today — rollback means redeploying the previous known-good commit through the same steps above. Do not treat this as sufficient for a high-traffic production rollback strategy; it is the honest current state, not a recommendation to leave it that way indefinitely (see risk in [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)).
