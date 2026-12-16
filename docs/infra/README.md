# Infra notes (VPS)

## n8n: stopped on purpose (2026-12-16)

The `n8n` container (compose project `/opt/n8n`) is **stopped, not removed**. Its restart policy is `"no"` in both the compose file and the container, so it stays down after a reboot.

- **Why:** no workflow receives real traffic.
  - "Goblin AI" (the LINE bot) was unpublished on 2026-12-16. Its webhook did not verify `x-line-signature`.
  - The LINE OA's webhook URL never pointed at n8n.
  - goblin-web-admin never calls n8n.
- **What still runs:** `n8n-postgres` must stay up. It is the main database of goblin-web-admin (DB `n8n`, also used by `scripts/backup/*`).
- **Kept as is:**
  - the container and `/opt/n8n/data`, which holds the encryption key
  - all 9 workflows and 7 credentials
  - the Caddy block for `n8n.goblinpdai.com`, which answers 502 while n8n is down
- **Version when stopped:** 2.49.9, pinned by digest. The compose reference is in `n8n-docker-compose.example.yml`.

### Bring n8n back

```bash
cd /opt/n8n
cp -p docker-compose.yml /root/backups/n8n-docker-compose.$(date -u +%Y%m%d-%H%M%S).yml

# 1. Restore the restart policy in docker-compose.yml (service n8n):
#      restart: unless-stopped
#    and drop the "Stopped on purpose" comment above it.

# 2. Start only n8n (never touch n8n-postgres):
docker compose up -d --no-deps n8n

# 3. Check
curl -s -o /dev/null -w '%{http_code}\n' https://n8n.goblinpdai.com/healthz/readiness   # expect 200
```

Only the **Global Error Handler** workflow comes back active. To bring the LINE bot back, see the next section.

### Re-enabling "Goblin AI" (LINE bot)

Do these in order:

1. **Verify LINE signatures first.** Turn on raw body in the webhook node. Then add a Code node right after it that computes `base64(HMAC-SHA256(channelSecret, rawBody))` and compares it with the `x-line-signature` header using a constant-time check. On a mismatch, answer 401 and stop. Keep the channel secret in a credential or an env var, never inside a node.
2. Publish the workflow: `docker exec n8n n8n publish:workflow --id=ig5vpqQb0gtZNd1a`, or use Publish in the editor.
3. In LINE Developers Console, set the webhook URL to the n8n production webhook URL, then click Verify. Turn on "Webhook redelivery" if you don't want to lose messages sent during downtime.

Never test the webhook with a POST. An unverified POST runs the workflow, which calls OpenAI and replies on LINE to real users.
