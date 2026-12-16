#!/bin/bash
# Daily: pg_dump -Fc of the n8n database (it also holds all
# goblin-web-admin data), encrypt it with openssl AES-256 + PBKDF2 using
# BACKUP_DB_PASSPHRASE, and upload it to R2 under db/n8n/.
# Retention: 30 days on R2, 7 days in /opt/n8n/backups.
#
# A run fails, and sends an alert email, when pg_dump errors, when
# pg_restore cannot read the archive, or when the encrypted dump is under
# 50% of the previous one. Old copies are pruned only after the new copy is
# safely on R2.
#
# Env overrides (tests only): BACKUP_DB_NAME, BACKUP_DB_LOCAL_DIR.
JOB=backup-db
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

DB_CONTAINER="n8n-postgres"
DB_USER="n8n"
DB_NAME="${BACKUP_DB_NAME:-n8n}"
LOCAL_DIR="${BACKUP_DB_LOCAL_DIR:-/opt/n8n/backups}"
LOCAL_KEEP_DAYS=7
REMOTE_KEEP_DAYS=30
MIN_RATIO_PERCENT=50

PLAIN=""
ENC_PARTIAL=""
job_cleanup() { rm -f -- ${PLAIN:+"$PLAIN"} ${ENC_PARTIAL:+"$ENC_PARTIAL"}; }

job_start
REMOTE_DIR="kb:$R2_BUCKET/db/$DB_NAME"

STEP="prepare $LOCAL_DIR"
mkdir -p "$LOCAL_DIR"
chmod 700 "$LOCAL_DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BASE="$DB_NAME-$STAMP.dump.enc"
ENC="$LOCAL_DIR/$BASE"
PLAIN="$LOCAL_DIR/.$DB_NAME-$STAMP.dump.partial"
ENC_PARTIAL="$ENC.partial"
PREVIOUS=$(find "$LOCAL_DIR" -maxdepth 1 -type f -name "$DB_NAME-*.dump.enc" -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2- || true)

STEP="pg_dump $DB_NAME"
log "pg_dump -Fc $DB_NAME"
docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom > "$PLAIN"

STEP="verify archive"
[ -s "$PLAIN" ] || { log "dump is empty"; exit 3; }
docker exec -i "$DB_CONTAINER" pg_restore --list < "$PLAIN" > /dev/null

STEP="encrypt"
openssl enc "${OPENSSL_ENC[@]}" -pass env:BACKUP_DB_PASSPHRASE -in "$PLAIN" -out "$ENC_PARTIAL"
rm -f -- "$PLAIN"; PLAIN=""
NEW_SIZE=$(stat -c %s "$ENC_PARTIAL")
if [ -n "$PREVIOUS" ]; then
  PREV_SIZE=$(stat -c %s "$PREVIOUS")
  if [ $(( NEW_SIZE * 100 )) -lt $(( PREV_SIZE * MIN_RATIO_PERCENT )) ]; then
    STEP="size check (new $NEW_SIZE bytes < ${MIN_RATIO_PERCENT}% of previous $PREV_SIZE bytes)"
    log "encrypted dump too small: $NEW_SIZE vs $PREV_SIZE bytes ($(basename "$PREVIOUS"))"
    exit 4
  fi
fi
mv -- "$ENC_PARTIAL" "$ENC"; ENC_PARTIAL=""
(cd "$LOCAL_DIR" && sha256sum "$BASE" > "$BASE.sha256")

STEP="upload to R2"
upload_verified "$ENC" "$REMOTE_DIR/$BASE"
upload_verified "$ENC.sha256" "$REMOTE_DIR/$BASE.sha256"

STEP="prune R2 (> $REMOTE_KEEP_DAYS days)"
rclone delete "$REMOTE_DIR" --min-age "${REMOTE_KEEP_DAYS}d" --include "$DB_NAME-*.dump.enc*"

STEP="prune local (> $LOCAL_KEEP_DAYS days)"
find "$LOCAL_DIR" -maxdepth 1 -type f -name "$DB_NAME-*.dump.enc*" -mtime +"$LOCAL_KEEP_DAYS" -delete

job_done "$BASE ($NEW_SIZE bytes) stored locally and on R2"
