#!/bin/sh
# Every-1-minute check: resolve publishing_jobs rows stuck at
# status='processing' for TikTok (chunk upload succeeded, TikTok itself
# hasn't confirmed a terminal outcome yet -- see poll-tiktok-processing/
# route.ts's own comment for the full async design and its 6h deadline).
# Wired into the host crontab (not run in-app -- this deployment has no
# worker/queue process, same reasoning as the other cron scripts here).
# Reads CRON_SECRET from .env rather than embedding it directly in
# crontab.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "poll-tiktok-processing-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "poll-tiktok-processing-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "poll-tiktok-processing-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/publishing/poll-tiktok-processing"
