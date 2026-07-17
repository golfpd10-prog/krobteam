# Runbook: Docker Operations

## Common commands

```bash
docker compose up -d goblin-web-admin       # start/update
docker compose logs -f goblin-web-admin     # tail logs
docker compose restart goblin-web-admin     # restart without rebuild
docker compose down                         # stop (does not remove the external n8n_default network)
docker compose build --no-cache goblin-web-admin   # force a clean rebuild
```

## Networking

`goblin-web-admin` joins the **external** `n8n_default` network rather than defining its own — this is intentional so it can reach `n8n-postgres` by container name. Do not change this to an internal/bridge network without updating `DB_HOST` and confirming n8n's network name hasn't changed.

## Environment variables

| Variable | Source | Notes |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `docker-compose.yml` | Points at the shared `n8n-postgres` container/database |
| `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | `.env.openai` (via override file, not committed) | |
| `NODE_ENV`, `PORT`, `HOSTNAME` | `docker-compose.yml` | Fixed for this service |

## Known risk: credentials in `docker-compose.yml`

`DB_PASSWORD` is currently a plaintext literal committed in `docker-compose.yml`. This is flagged as a risk in [FOUNDATION-REVIEW.md](../FOUNDATION-REVIEW.md) — moving it to an env file/secret store is an operational hardening task, not a Foundation v1 blocker, but should not be treated as acceptable long-term.

## Health check

No `HEALTHCHECK` is defined in the `Dockerfile` today. `docker compose ps` will show the container as running even if the Next.js process inside has crash-looped in a way Docker doesn't detect. Manual verification (`docker compose logs`, hitting a known route) is currently required after any deploy or restart.
