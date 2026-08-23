#!/bin/sh
# Agenda CMO auto-publish worker cron runner (Controlled Cron Activation
# round). Calls /api/system/publishing/auto-publish-scheduled-posts,
# same X-Cron-Secret pattern as every other cron script here. Intended
# interval: every 1 minute, matching poll-tiktok-processing-cron.sh's
# cadence -- NOT wired into the real host crontab by this commit (see
# this round's own report: installing the actual crontab entry is a
# separate, explicitly-approved step).
#
# This script has NO awareness of system_settings.auto_publish_mode --
# the route itself is the single source of truth for mode dispatch
# (disabled/dry_run/live). Calling this script never forces live
# behavior; it is inert whenever the mode is 'disabled', regardless of
# how often or how many times it fires. The script's only job is to
# invoke the endpoint safely and log the outcome -- it never inspects or
# changes auto_publish_mode itself.
#
# Lock (flock, non-blocking): if a previous invocation is still running
# when the next minute's cron fires, this run exits immediately (logged
# as skipped) rather than overlapping. The worker's own SELECT ... FOR
# UPDATE SKIP LOCKED claim logic already tolerates concurrent workers
# safely (proven in the Round 8 corrective audit's concurrency tests),
# but overlapping HTTP calls from the SAME cron schedule serve no
# purpose and only add load, so this script avoids it at the transport
# level too. Lock file lives in /tmp (cleared on host reboot, which is
# fine -- a stale lock across a reboot would be wrong anyway).
#
# Timeout: 60s (--max-time), generous for a batch worker call that does
# at most DEFAULT_BATCH_SIZE=20 schedules per invocation but still far
# short of cron's own 1-minute interval, so a hung call can never stack
# with the next minute's run even if the lock somehow didn't apply.
#
# Logging: every line is timestamped (UTC, ISO-8601) so a log file
# spanning many days of per-minute firings can be audited by time
# range. Logs the worker's own "mode" and "message" summary fields
# (counts only -- see the route's own comment: never caption/media/
# token content) via jq, falling back to the raw HTTP status if jq is
# unavailable or the response isn't valid JSON. Both the success-path
# summary and the failure-path body are capped at 500 bytes (head -c)
# before ever reaching the log -- neither the worker's response shape
# nor jq's own behavior is trusted to stay small on its own.
set -eu

APP_DIR="/opt/goblin-web-admin-frontend"
ENV_FILE="$APP_DIR/.env"
LOCK_FILE="/tmp/auto-publish-scheduled-posts-cron.lock"
LOG_PREFIX="auto-publish-scheduled-posts-cron"

now() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "$(now) $LOG_PREFIX: previous run still in progress, skipping"
  exit 0
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "$(now) $LOG_PREFIX: $ENV_FILE not found" >&2
  exit 1
fi

CRON_SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2-)

if [ -z "$CRON_SECRET" ]; then
  echo "$(now) $LOG_PREFIX: CRON_SECRET is empty in $ENV_FILE" >&2
  exit 1
fi

RESPONSE_FILE=$(mktemp)
trap 'rm -f "$RESPONSE_FILE"' EXIT

HTTP_CODE=$(curl -sS --max-time 60 -o "$RESPONSE_FILE" -w "%{http_code}" \
  -X POST \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://krobteam.com/api/system/publishing/auto-publish-scheduled-posts" || echo "000")

if [ "$HTTP_CODE" != "200" ]; then
  echo "$(now) $LOG_PREFIX: HTTP $HTTP_CODE (non-200) -- body: $(head -c 500 "$RESPONSE_FILE" 2>/dev/null)"
  exit 1
fi

RAW_SUMMARY=$(jq -r '"mode=" + .mode + " " + .message' "$RESPONSE_FILE" 2>/dev/null) || RAW_SUMMARY="(jq unavailable or non-JSON response)"
SUMMARY=$(printf '%s' "$RAW_SUMMARY" | head -c 500)
echo "$(now) $LOG_PREFIX: HTTP $HTTP_CODE $SUMMARY"
