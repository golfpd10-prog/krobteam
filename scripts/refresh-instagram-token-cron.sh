#!/bin/sh
# Daily check: refresh the self-use Instagram long-lived token
# (60-day validity) once it's within 30 days of expiry, per Instagram's
# own refresh policy. Wired into the host crontab (not run in-app -- this
# deployment has no worker/queue process, same reasoning as the other
# cron scripts here). Reads CRON_SECRET from .env rather than embedding
# it directly in crontab.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "refresh-instagram-token-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "refresh-instagram-token-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "refresh-instagram-token-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/publishing/refresh-instagram-token"
