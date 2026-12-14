#!/bin/sh
# Every-6-hours check: refresh TikTok Shop's ~7-day access token once it's
# within 2 days of expiry (see refresh-tiktok-shop-token/route.ts's own
# comment for why this is far more frequent than refresh-instagram-token's
# daily/30-day pattern -- Instagram's 60-day token has a lot more slack).
# Wired into the host crontab (not run in-app -- this deployment has no
# worker/queue process, same reasoning as the other cron scripts here).
# Reads CRON_SECRET from .env rather than embedding it directly in
# crontab.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "refresh-tiktok-shop-token-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "refresh-tiktok-shop-token-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "refresh-tiktok-shop-token-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/commerce/refresh-tiktok-shop-token"
