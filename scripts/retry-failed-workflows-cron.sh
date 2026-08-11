#!/bin/sh
# Hourly sweep: auto-retry Marketing Workflows stuck at status='failed',
# capped at AUTO_RETRY_MAX_ATTEMPTS attempts per workflow (see
# src/lib/marketing-workflow-retry.ts). Wired into the host crontab (not
# run in-app -- this deployment has no worker/queue process, see
# docs/runbooks/ for the deployment shape). Reads CRON_SECRET from .env
# rather than embedding it directly in crontab. Same pattern as
# check-token-expiry-cron.sh, hourly rather than daily since a failed
# workflow is Owner-visible content generation stuck mid-flight, not a
# slow-moving token-expiry check.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "retry-failed-workflows-cron: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "retry-failed-workflows-cron: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

curl -sS -o /dev/null -w "retry-failed-workflows-cron: HTTP %{http_code}\n" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/marketing/retry-failed-workflows"
