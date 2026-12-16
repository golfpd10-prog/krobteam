# shellcheck shell=bash
# Shared helpers for the KrobTeam offsite backup jobs (scripts/backup/*.sh).
#
# Every job:
#   - runs with set -euo pipefail and umask 077, and takes a per-job flock
#   - reads R2 and encryption secrets from /opt/krobteam-backup.env through
#     `source` only. Never copy them anywhere else.
#   - reads the Resend key and alert recipient from goblin-web-admin's .env
#     when it sends a message
#   - emails ALERT_EMAIL_TO when it fails, from an EXIT trap
#
# Secrets never appear on a command line. openssl gets them with
# -pass env:..., curl gets the Resend key through a file descriptor, and
# rclone gets its credentials from RCLONE_CONFIG_* environment variables.
#
# Remotes (configured from the environment, no rclone.conf):
#   kb:       the R2 bucket's S3 API (bucket name in R2_BUCKET)
#   kbcrypt:  rclone crypt over kb:$R2_BUCKET/files (BACKUP_RCLONE_PASSWORD)
# Tests can point kb: at a local folder by exporting
# RCLONE_CONFIG_KB_TYPE=alias and RCLONE_CONFIG_KB_REMOTE=/some/dir first.
set -euo pipefail
umask 077

# cron's PATH is only /usr/bin:/bin. The verified rclone (1.76+) is in
# /usr/local/bin. The Ubuntu 1.60 package in /usr/bin gets a spurious 501
# from R2 after every upload (HEAD ?versionId=...), so it must not be used.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# The R2 token has a client IP filter for the server's IPv4 address. The
# server prefers IPv6, so every rclone call must go out over IPv4 or R2
# answers 403. rclone reads this as --bind 0.0.0.0, which forces IPv4.
export RCLONE_BIND=0.0.0.0

: "${JOB:?JOB must be set before sourcing lib.sh}"
BACKUP_ENV_FILE="/opt/krobteam-backup.env"
ALERT_ENV_FILE="/opt/goblin-web-admin-frontend/.env"

# openssl settings for every encrypted file. Decryption must use the same
# values: openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000.
OPENSSL_ENC=(-aes-256-cbc -pbkdf2 -iter 200000 -salt)
OPENSSL_DEC=(-d -aes-256-cbc -pbkdf2 -iter 200000)

log() { printf '%s [%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$JOB" "$*"; }

# Read one KEY=value from goblin's .env without sourcing the whole file.
alert_env_value() {
  local line
  line=$(grep -m1 -E "^$1=" "$ALERT_ENV_FILE" 2>/dev/null || true)
  line=${line#*=}
  line=${line%\"}; line=${line#\"}; line=${line%\'}; line=${line#\'}
  printf '%s' "$line"
}

# send_email SUBJECT TEXT. Returns non-zero if the email could not be sent.
send_email() {
  local subject=$1 text=$2 key to from payload response
  key=$(alert_env_value RESEND_API_KEY)
  to=$(alert_env_value ALERT_EMAIL_TO)
  from=$(alert_env_value RESEND_FROM_EMAIL)
  from=${from:-"KrobTeam <noreply@krobteam.com>"}
  if [ -z "$key" ] || [ -z "$to" ]; then
    log "EMAIL NOT SENT: RESEND_API_KEY or ALERT_EMAIL_TO missing in $ALERT_ENV_FILE"
    return 1
  fi
  payload=$(jq -n --arg from "$from" --arg to "$to" --arg subject "$subject" --arg text "$text" \
    '{from:$from, to:[$to], subject:$subject, text:$text}')
  if response=$(curl --fail-with-body --silent --show-error --max-time 20 \
      -X POST https://api.resend.com/emails \
      -H @<(printf 'Authorization: Bearer %s\n' "$key") \
      -H 'Content-Type: application/json' \
      --data-binary @<(printf '%s' "$payload")); then
    log "email sent (resend id $(printf '%s' "$response" | jq -r '.id // "?"'))"
  else
    log "EMAIL FAILED: $(printf '%s' "$response" | jq -r '.message // .name // "unknown error"' 2>/dev/null || echo 'unknown error')"
    return 1
  fi
}

STEP="start"
JOB_FINISHED=0
# Jobs may override this to remove temp files, containers, etc.
job_cleanup() { :; }

_on_exit() {
  local code=$?
  job_cleanup || true
  if [ "$JOB_FINISHED" -eq 1 ]; then return; fi
  [ "$code" -eq 0 ] && code=1
  log "FAILED at step: $STEP (exit $code)"
  send_email "[KrobTeam] backup job $JOB FAILED on $(hostname)" \
    "$(printf 'Backup job "%s" failed.\n\nTime (UTC): %s\nStep: %s\nExit code: %s\n\nDetails are in /var/log/krobteam-backup.log on the server.' \
      "$JOB" "$(date -u '+%Y-%m-%d %H:%M:%S')" "$STEP" "$code")" || true
  exit "$code"
}

job_start() {
  trap _on_exit EXIT
  STEP="acquire lock"
  exec 9>"/run/lock/krobteam-backup-$JOB.lock"
  flock -n 9 || { log "another $JOB run is still in progress"; exit 1; }

  STEP="load $BACKUP_ENV_FILE"
  set -a
  # shellcheck source=/dev/null
  . "$BACKUP_ENV_FILE"
  set +a
  local v
  for v in R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_ENDPOINT R2_BUCKET BACKUP_DB_PASSPHRASE BACKUP_RCLONE_PASSWORD; do
    [ -n "${!v:-}" ] || { log "$v is empty in $BACKUP_ENV_FILE"; exit 1; }
  done

  STEP="configure rclone"
  if [ -z "${RCLONE_CONFIG_KB_TYPE:-}" ]; then
    export RCLONE_CONFIG_KB_TYPE=s3
    export RCLONE_CONFIG_KB_PROVIDER=Cloudflare
    export RCLONE_CONFIG_KB_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
    export RCLONE_CONFIG_KB_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
    export RCLONE_CONFIG_KB_ENDPOINT="$R2_ENDPOINT"
    export RCLONE_CONFIG_KB_REGION=auto
    # The token is scoped to one bucket and may not create or list buckets.
    export RCLONE_CONFIG_KB_NO_CHECK_BUCKET=true
  fi
  export RCLONE_CONFIG_KBCRYPT_TYPE=crypt
  export RCLONE_CONFIG_KBCRYPT_REMOTE="kb:$R2_BUCKET/files"
  export RCLONE_CONFIG_KBCRYPT_FILENAME_ENCRYPTION=standard
  export RCLONE_CONFIG_KBCRYPT_DIRECTORY_NAME_ENCRYPTION=true
  RCLONE_CONFIG_KBCRYPT_PASSWORD=$(printf '%s\n' "$BACKUP_RCLONE_PASSWORD" | rclone obscure -)
  export RCLONE_CONFIG_KBCRYPT_PASSWORD
  # No rclone.conf on purpose; silence the "config file not found" notice.
  export RCLONE_CONFIG=/dev/null
}

job_done() {
  JOB_FINISHED=1
  log "OK: $*"
}

# remote_size REMOTE_PATH prints the size in bytes of one remote object.
remote_size() { rclone lsf --format s "$1" 2>/dev/null | head -n 1; }

# upload_verified LOCAL REMOTE_PATH uploads one file and confirms the remote size.
upload_verified() {
  local src=$1 dst=$2 want got
  want=$(stat -c %s "$src")
  rclone copyto "$src" "$dst"
  got=$(remote_size "$dst")
  if [ "$got" != "$want" ]; then
    log "remote size mismatch for $dst: local $want, remote ${got:-missing}"
    return 1
  fi
}
