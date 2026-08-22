#!/bin/sh
# Hourly check: refresh TikTok Content Posting's ~24h access token once
# it's within 6 hours of expiry (see refresh-tiktok-content-token/route.ts's
# own comment -- far more frequent than even refresh-tiktok-shop-token's
# every-6-hours pattern, since this token's whole life is shorter than
# that cron's own interval would allow).
# Wired into the host crontab (not run in-app -- this deployment has no
# worker/queue process, same reasoning as the other cron scripts here).
# Reads CRON_SECRET from .env rather than embedding it directly in
# crontab.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "refresh-tiktok-content-token-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "refresh-tiktok-content-token-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "refresh-tiktok-content-token-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/publishing/refresh-tiktok-content-token"
