#!/bin/bash
# Weekly: prove the offsite backups can actually be restored, then email
# the result (success or failure).
#
#  1. DB: download the newest db/n8n dump from R2, check its sha256,
#     decrypt it, pg_restore it into a throwaway container (no network,
#     same image as production), and compare per-table row counts with the
#     live database.
#  2. Files: download a few sample files through rclone crypt and compare
#     their sha256 with the local originals.
#  3. Secrets: download the newest secrets archive, check its sha256,
#     decrypt it and list the tar (nothing is extracted).
# Everything temporary (download folder, container) is removed at the end.
JOB=restore-test
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

DB_NAME="n8n"
LIVE_CONTAINER="n8n-postgres"
LIVE_USER="n8n"
IMAGE="pgvector/pgvector:pg16"
MAX_DB_AGE_HOURS=36
MAX_SECRETS_AGE_DAYS=8
MIN_ROW_RATIO_PERCENT=95
SAMPLES_PER_SOURCE=3

TMP=""
CONTAINER=""
job_cleanup() {
  [ -n "$CONTAINER" ] && docker rm -f -v "$CONTAINER" > /dev/null 2>&1
  [ -n "$TMP" ] && rm -rf -- "$TMP"
}

# Per-table row counts as "table=count" lines, sorted.
COUNT_SQL="select c.relname || '=' || (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text
  from pg_class c join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relkind = 'r' order by 1"

stamp_age_hours() {  # stamp like 20261216T020000Z -> age in hours
  local s=$1
  echo $(( ( $(date -u +%s) - $(date -u -d "${s:0:4}-${s:4:2}-${s:6:2} ${s:9:2}:${s:11:2}:${s:13:2}" +%s) ) / 3600 ))
}

job_start
TMP=$(mktemp -d /var/tmp/krobteam-restore-test.XXXXXX)
REPORT=()

# ---- 1. database -------------------------------------------------------
STEP="find newest DB backup on R2"
DB_REMOTE="kb:$R2_BUCKET/db/$DB_NAME"
LATEST=$(rclone lsf "$DB_REMOTE" --include "$DB_NAME-*.dump.enc" | sort | tail -n 1)
[ -n "$LATEST" ] || { log "no DB backup found on R2"; exit 1; }
DB_STAMP=${LATEST#"$DB_NAME"-}; DB_STAMP=${DB_STAMP%.dump.enc}
DB_AGE=$(stamp_age_hours "$DB_STAMP")
[ "$DB_AGE" -le "$MAX_DB_AGE_HOURS" ] || { STEP="newest DB backup is ${DB_AGE}h old ($LATEST)"; exit 1; }

STEP="download + verify $LATEST"
rclone copyto "$DB_REMOTE/$LATEST" "$TMP/$LATEST"
rclone copyto "$DB_REMOTE/$LATEST.sha256" "$TMP/$LATEST.sha256"
(cd "$TMP" && sha256sum -c --quiet "$LATEST.sha256")

STEP="decrypt $LATEST"
openssl enc "${OPENSSL_DEC[@]}" -pass env:BACKUP_DB_PASSPHRASE -in "$TMP/$LATEST" -out "$TMP/db.dump"
rm -f -- "$TMP/$LATEST"

STEP="start throwaway postgres"
CONTAINER="krobteam-restore-test-$$"
docker run -d --rm --name "$CONTAINER" --network none \
  -e POSTGRES_USER="$LIVE_USER" -e POSTGRES_DB=restore_test \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" "$IMAGE" > /dev/null
for _ in $(seq 1 60); do
  docker exec "$CONTAINER" pg_isready -U "$LIVE_USER" -d restore_test -q 2>/dev/null && break
  sleep 1
done
# pg_isready can pass during the image's init restart; wait for the final server.
sleep 3
docker exec "$CONTAINER" pg_isready -U "$LIVE_USER" -d restore_test -q

STEP="pg_restore $LATEST"
START=$(date +%s)
docker exec -i "$CONTAINER" pg_restore -U "$LIVE_USER" -d restore_test --exit-on-error < "$TMP/db.dump"
RESTORE_SECONDS=$(( $(date +%s) - START ))
rm -f -- "$TMP/db.dump"

STEP="compare row counts"
docker exec "$CONTAINER" psql -U "$LIVE_USER" -d restore_test -tAc "$COUNT_SQL" > "$TMP/backup.txt"
docker exec "$LIVE_CONTAINER" psql -U "$LIVE_USER" -d "$DB_NAME" -tAc "$COUNT_SQL" 2> /dev/null > "$TMP/live.txt"
# comm/join need the shell's own sort order, not postgres collation order.
sort -o "$TMP/backup.txt" "$TMP/backup.txt"; sort -o "$TMP/live.txt" "$TMP/live.txt"
B_TABLES=$(wc -l < "$TMP/backup.txt"); L_TABLES=$(wc -l < "$TMP/live.txt")
B_ROWS=$(awk -F= '{s+=$2} END {print s+0}' "$TMP/backup.txt")
L_ROWS=$(awk -F= '{s+=$2} END {print s+0}' "$TMP/live.txt")
ONLY_LIVE=$(comm -13 <(cut -d= -f1 "$TMP/backup.txt") <(cut -d= -f1 "$TMP/live.txt") | paste -sd, -)
DIFFS=$(join -t= "$TMP/backup.txt" "$TMP/live.txt" | awk -F= '$2 != $3 {printf "%s %s->%s, ", $1, $2, $3}')
REPORT+=("DB: $LATEST (${DB_AGE}h old) restored in ${RESTORE_SECONDS}s")
REPORT+=("    tables backup/live: $B_TABLES/$L_TABLES, rows backup/live: $B_ROWS/$L_ROWS")
[ -n "$ONLY_LIVE" ] && REPORT+=("    tables only in live (created after the dump?): $ONLY_LIVE")
[ -n "$DIFFS" ] && REPORT+=("    row count changes since the dump: ${DIFFS%, }")
docker rm -f -v "$CONTAINER" > /dev/null; CONTAINER=""
if [ "$B_TABLES" -eq 0 ] || [ $(( B_ROWS * 100 )) -lt $(( L_ROWS * MIN_ROW_RATIO_PERCENT )) ] \
   || [ $(( B_TABLES * 100 )) -lt $(( L_TABLES * MIN_ROW_RATIO_PERCENT )) ]; then
  STEP="row counts too far from live ($B_TABLES/$L_TABLES tables, $B_ROWS/$L_ROWS rows)"
  exit 5
fi

# ---- 2. files ----------------------------------------------------------
for pair in "www:/var/www/krobteam" "media:/opt/goblin-media-storage"; do
  name=${pair%%:*}; src=${pair#*:}
  STEP="sample files from $src"
  # Only files untouched for 2+ days, so a change since the last sync is
  # not reported as a mismatch.
  mapfile -t samples < <(cd "$src" && find . -type f -size -5M -mmin +2880 -printf '%P\n' | shuf -n "$SAMPLES_PER_SOURCE")
  [ "${#samples[@]}" -gt 0 ] || { log "no sample files found in $src"; exit 1; }
  for rel in "${samples[@]}"; do
    rclone copyto "kbcrypt:current/$name/$rel" "$TMP/sample"
    want=$(sha256sum < "$src/$rel"); got=$(sha256sum < "$TMP/sample")
    [ "$want" = "$got" ] || { STEP="sha256 mismatch for $name sample"; exit 6; }
    rm -f -- "$TMP/sample"
  done
  REPORT+=("Files ($name): ${#samples[@]} random samples downloaded and matched sha256")
done

# ---- 3. secrets --------------------------------------------------------
STEP="find newest secrets archive on R2"
S_REMOTE="kb:$R2_BUCKET/secrets"
S_LATEST=$(rclone lsf "$S_REMOTE" --include 'secrets-*.tar.gz.enc' | sort | tail -n 1)
[ -n "$S_LATEST" ] || { log "no secrets archive found on R2"; exit 1; }
S_STAMP=${S_LATEST#secrets-}; S_STAMP=${S_STAMP%.tar.gz.enc}
S_AGE=$(( $(stamp_age_hours "$S_STAMP") / 24 ))
[ "$S_AGE" -le "$MAX_SECRETS_AGE_DAYS" ] || { STEP="newest secrets archive is ${S_AGE} days old"; exit 1; }
STEP="download + verify $S_LATEST"
rclone copyto "$S_REMOTE/$S_LATEST" "$TMP/$S_LATEST"
rclone copyto "$S_REMOTE/$S_LATEST.sha256" "$TMP/$S_LATEST.sha256"
(cd "$TMP" && sha256sum -c --quiet "$S_LATEST.sha256")
S_COUNT=$(openssl enc "${OPENSSL_DEC[@]}" -pass env:BACKUP_DB_PASSPHRASE -in "$TMP/$S_LATEST" | tar -tzf - | wc -l)
[ "$S_COUNT" -gt 0 ] || { STEP="secrets archive is empty"; exit 1; }
REPORT+=("Secrets: $S_LATEST (${S_AGE} days old) decrypted, $S_COUNT files listed")

STEP="send report"
TEXT=$(printf 'Weekly restore test passed.\n\n%s\n\nTime (UTC): %s\n' "$(printf '%s\n' "${REPORT[@]}")" "$(date -u '+%Y-%m-%d %H:%M:%S')")
printf '%s\n' "${REPORT[@]}"
send_email "[KrobTeam] weekly restore test passed on $(hostname)" "$TEXT"
job_done "restore test passed"
