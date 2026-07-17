# Runbook: Restore

## Precondition

Because the database is shared with n8n (see [backup.md](backup.md)), **restoring always affects both systems**. Coordinate with anyone operating n8n workflows before restoring in a shared environment — this is not an isolated rollback of Goblin AI data alone.

## Procedure (from a `pg_dump -F c` custom-format backup)

```bash
docker cp ./backups/n8n-backup-YYYY-MM-DD.dump n8n-postgres:/tmp/restore.dump
docker exec n8n-postgres pg_restore -U n8n -d n8n --clean --if-exists /tmp/restore.dump
```

`--clean --if-exists` drops conflicting objects before recreating them — review the dump's contents first if you only intend to restore a subset of tables; a full restore overwrites current state for both applications sharing this database.

## After restoring

1. Restart `goblin-web-admin` (`docker compose restart goblin-web-admin`) so the connection pool (`src/lib/db.ts`) doesn't hold stale prepared statements/state against a database that changed underneath it.
2. Verify tenant data: `SELECT * FROM tenants;` and spot-check `managers`/`tasks` for the demo tenant.
3. Verify pgvector search still functions (run one Knowledge Assistant query) — embedding columns are the most likely thing to look "restored" but behave incorrectly if the extension version drifted.

## Point-in-time recovery

Not available — only whole-dump restore from whatever backups exist per [backup.md](backup.md). If point-in-time recovery becomes a requirement (e.g. once real customer data is at stake), it requires WAL archiving or a managed Postgres provider with PITR — an infrastructure decision to make when that requirement is real, not designed speculatively here.
