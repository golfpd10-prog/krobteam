#!/bin/bash
# Daily: sync /var/www/krobteam and /opt/goblin-media-storage to R2 through
# rclone crypt (BACKUP_RCLONE_PASSWORD), so file contents and names are
# encrypted.
#
# Layout inside kbcrypt: (kb:$R2_BUCKET/files):
#   current/<name>/...          mirror of the source
#   archive/<UTC stamp>/<name>/ files that a sync replaced or deleted
# Archive folders older than 30 days (by their stamp name) are purged, so an
# accidental local delete can be recovered for 30 days.
JOB=backup-files
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

SOURCES=(
  "www:/var/www/krobteam"
  "media:/opt/goblin-media-storage"
)
ARCHIVE_KEEP_DAYS=30

job_start
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

for pair in "${SOURCES[@]}"; do
  name=${pair%%:*}
  src=${pair#*:}
  STEP="sync $src"
  [ -d "$src" ] || { log "source missing: $src"; exit 1; }
  log "sync $src -> kbcrypt:current/$name"
  rclone sync "$src" "kbcrypt:current/$name" \
    --backup-dir "kbcrypt:archive/$STAMP/$name" --fast-list -q
  STEP="check $src"
  # Every local file must exist on the remote at the same size. Hash
  # checking would mean downloading everything; the weekly restore test
  # compares sha256 of sample files.
  # rclone logs "No common hash found" (local vs crypt) at ERROR level even
  # though it is expected. Drop that line and keep any other output.
  rclone check "$src" "kbcrypt:current/$name" --one-way --size-only --fast-list -q \
    2> >(grep -v 'No common hash found' >&2)
done

STEP="purge archive (> $ARCHIVE_KEEP_DAYS days)"
CUTOFF=$(date -u -d "-$ARCHIVE_KEEP_DAYS days" +%Y%m%dT%H%M%SZ)
while IFS= read -r dir; do
  dir=${dir%/}
  [[ $dir =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || continue
  if [[ $dir < $CUTOFF ]]; then
    log "purge kbcrypt:archive/$dir"
    rclone purge "kbcrypt:archive/$dir"
  fi
done < <(rclone lsf --dirs-only "kbcrypt:archive" 2>/dev/null || true)

job_done "synced ${#SOURCES[@]} folders (archive stamp $STAMP)"
