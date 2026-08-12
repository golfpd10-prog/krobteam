#!/bin/sh
# Every-15-minutes Lazada order sync. NOT yet wired into the host crontab
# (staged rollout, 2026-08-12 -- see src/lib/commerce-sync.ts's
# syncAllLazadaShops): a bounded live insert test and a full 30-day
# backfill both need reviewing first. Once confirmed, add to crontab:
#   */15 * * * * /opt/goblin-web-admin-frontend/scripts/sync-lazada-orders-cron.sh >> /var/log/commerce-lazada-sync-cron.log 2>&1
# Same CRON_SECRET-from-.env pattern as retry-failed-workflows-cron.sh.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "sync-lazada-orders-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "sync-lazada-orders-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "sync-lazada-orders-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/commerce/sync-lazada-orders"
