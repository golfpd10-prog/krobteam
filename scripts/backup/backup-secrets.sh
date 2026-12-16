#!/bin/bash
# Weekly: tar the secrets and config needed to rebuild the server, encrypt
# the archive with openssl AES-256 + PBKDF2 (BACKUP_DB_PASSPHRASE), and
# upload it to R2 under secrets/. Kept 30 days on R2. No local copy is kept,
# and the archive never touches disk unencrypted.
#
# /opt/krobteam-backup.env is deliberately NOT included. It holds the
# passphrase that decrypts this archive, so it must be stored off the server
# (a password manager).
JOB=backup-secrets
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

# Paths relative to / so the archive unpacks to the same locations.
FILES=(
  opt/goblin-web-admin-frontend/.env
  opt/goblin-web-admin-frontend/.env.openai
  opt/goblin-web-admin-frontend/docker-compose.yml
  opt/goblin-web-admin-frontend/docker-compose.override.yml
  opt/pa-khang-baan/.env
  opt/pa-khang-baan/docker-compose.yml
  opt/n8n/.env
  opt/n8n/docker-compose.yml
  opt/n8n/data/config
  etc/caddy/Caddyfile
)
REMOTE_KEEP_DAYS=30

TMP=""
job_cleanup() { [ -n "$TMP" ] && rm -rf -- "$TMP"; }

job_start
REMOTE_DIR="kb:$R2_BUCKET/secrets"

STEP="collect files"
TMP=$(mktemp -d /var/tmp/krobteam-backup-secrets.XXXXXX)
for f in "${FILES[@]}"; do
  [ -f "/$f" ] || { log "missing: /$f"; exit 1; }
done
crontab -l > "$TMP/root-crontab.txt"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BASE="secrets-$STAMP.tar.gz.enc"
OUT="$TMP/$BASE"

STEP="tar + encrypt"
tar -czf - -C / "${FILES[@]}" -C "$TMP" root-crontab.txt \
  | openssl enc "${OPENSSL_ENC[@]}" -pass env:BACKUP_DB_PASSPHRASE -out "$OUT"

STEP="verify archive"
COUNT=$(openssl enc "${OPENSSL_DEC[@]}" -pass env:BACKUP_DB_PASSPHRASE -in "$OUT" | tar -tzf - | wc -l)
[ "$COUNT" -eq $(( ${#FILES[@]} + 1 )) ] || { log "archive lists $COUNT entries, expected $(( ${#FILES[@]} + 1 ))"; exit 3; }
(cd "$TMP" && sha256sum "$BASE" > "$BASE.sha256")

STEP="upload to R2"
upload_verified "$OUT" "$REMOTE_DIR/$BASE"
upload_verified "$OUT.sha256" "$REMOTE_DIR/$BASE.sha256"

STEP="prune R2 (> $REMOTE_KEEP_DAYS days)"
rclone delete "$REMOTE_DIR" --min-age "${REMOTE_KEEP_DAYS}d" --include 'secrets-*.tar.gz.enc*'

job_done "$BASE ($COUNT files) on R2"
