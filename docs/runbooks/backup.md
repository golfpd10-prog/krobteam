# Runbook: Backup

## Scope

The database is shared with n8n (`n8n-postgres` / database `n8n`) — a backup of this database backs up n8n's workflow data too, and vice versa. There is no isolated way to back up only Goblin AI's tables without also capturing n8n's.

## Recommended procedure (no automated backup pipeline exists today — this is manual guidance, not a running process)

```bash
docker exec n8n-postgres pg_dump -U n8n -d n8n -F c -f /tmp/n8n-backup-$(date +%F).dump
docker cp n8n-postgres:/tmp/n8n-backup-$(date +%F).dump ./backups/
```

Include pgvector extension data — `pg_dump -F c` (custom format) preserves it correctly; plain-text `.sql` dumps of pgvector columns should be verified for round-trip fidelity before relying on them.

## What to back up

1. Full database dump (above) — covers `tenants`, `managers`, `tasks`, all `knowledge_*` tables, `sessions`/`message_logs`, and n8n's own tables.
2. `scripts/sql/` directory (already in version control — recoverable from git, but confirm it's actually committed, not just local).
3. `.env.openai` and any other uncommitted secrets — back these up out-of-band (secret manager or secure vault), never into the same location as the code repository.

## Known gap

No automated/scheduled backup job exists today. This is a named risk (see [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md)) — establishing a scheduled `pg_dump` (cron or managed provider snapshot) is an operational task to prioritize before real customer data accumulates, not a Foundation v1 documentation deliverable to design further here.
