#!/bin/sh
# Daily sweep: delete agency-site leads untouched for 2 years (except
# status 'won'), per /privacy -- see
# src/app/api/system/leads/purge-expired/route.ts. Wired into the host
# crontab like the other *-cron.sh scripts. Reads CRON_SECRET from .env
# rather than embedding it in crontab. The response body (counts only, no
# personal data) is printed for the cron log.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "purge-expired-leads-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "purge-expired-leads-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -w "\npurge-expired-leads-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/leads/purge-expired"
