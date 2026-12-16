# KrobTeam offsite backups (Cloudflare R2)

| Job | Schedule (UTC) | What | Where |
|---|---|---|---|
| `backup-db.sh` | daily | `pg_dump -Fc` of the `n8n` DB (n8n + all goblin-web-admin data), openssl AES-256 + PBKDF2 | R2 `db/n8n/` (30 days), `/opt/n8n/backups` (7 days) |
| `backup-files.sh` | daily | `/var/www/krobteam` and `/opt/goblin-media-storage` via rclone crypt | R2 `files/` (encrypted names); replaced or deleted files go to `archive/<stamp>/` for 30 days |
| `backup-secrets.sh` | weekly | .env files, compose files, `/opt/n8n/data/config`, Caddyfile, root crontab: tar.gz, then openssl | R2 `secrets/` (30 days) |
| `restore-test.sh` | weekly | Downloads from R2, decrypts, restores the DB into a throwaway container, compares row counts, checks sample files and the secrets archive, emails the result | – |

- **Secrets:** `/opt/krobteam-backup.env` holds the R2 token (scoped to this bucket only), `BACKUP_DB_PASSPHRASE` and `BACKUP_RCLONE_PASSWORD`. It is mode 600, read via `source`, and **is not backed up by these jobs**. Keep its values in a password manager. Without them nothing here can be decrypted.
- **Alerts:** any failure emails `ALERT_EMAIL_TO` through Resend, using the key in goblin's `.env`.
- **Network:** the token has a client IP filter (the server's IPv4), so `lib.sh` sets `RCLONE_BIND=0.0.0.0` and uses rclone from `/usr/local/bin` (1.76.1, signature-verified).
- **Logs:** everything is written to `/var/log/krobteam-backup.log`, which logrotate rotates.

## Manual restore (new server)

Re-create `/opt/krobteam-backup.env` from the password manager. Then:

```bash
set -a; . /opt/krobteam-backup.env; set +a
# rclone 1.76+ (not the Ubuntu 1.60 package). Force IPv4, because the R2
# token only accepts the server's IPv4 address. On a new server, update
# the token's IP filter first.
export RCLONE_BIND=0.0.0.0
export RCLONE_CONFIG=/dev/null
export RCLONE_CONFIG_KB_TYPE=s3 RCLONE_CONFIG_KB_PROVIDER=Cloudflare RCLONE_CONFIG_KB_REGION=auto \
  RCLONE_CONFIG_KB_NO_CHECK_BUCKET=true RCLONE_CONFIG_KB_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  RCLONE_CONFIG_KB_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" RCLONE_CONFIG_KB_ENDPOINT="$R2_ENDPOINT"
export RCLONE_CONFIG_KBCRYPT_TYPE=crypt RCLONE_CONFIG_KBCRYPT_REMOTE="kb:$R2_BUCKET/files" \
  RCLONE_CONFIG_KBCRYPT_FILENAME_ENCRYPTION=standard RCLONE_CONFIG_KBCRYPT_DIRECTORY_NAME_ENCRYPTION=true
export RCLONE_CONFIG_KBCRYPT_PASSWORD="$(printf '%s\n' "$BACKUP_RCLONE_PASSWORD" | rclone obscure -)"

# 1. secrets + config (restores files to their original paths under /)
f=$(rclone lsf "kb:$R2_BUCKET/secrets" --include '*.tar.gz.enc' | sort | tail -1)
rclone cat "kb:$R2_BUCKET/secrets/$f" \
  | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_DB_PASSPHRASE | tar -xzf - -C /

# 2. database (after n8n-postgres is up and the n8n DB exists and is empty)
f=$(rclone lsf "kb:$R2_BUCKET/db/n8n" --include '*.dump.enc' | sort | tail -1)
rclone cat "kb:$R2_BUCKET/db/n8n/$f" \
  | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_DB_PASSPHRASE \
  | docker exec -i n8n-postgres pg_restore -U n8n -d n8n --exit-on-error

# 3. files
rclone copy kbcrypt:current/www   /var/www/krobteam
rclone copy kbcrypt:current/media /opt/goblin-media-storage
```

The crypt settings (`standard` filename encryption, directory names encrypted, no password2) and the openssl settings (`-aes-256-cbc -pbkdf2 -iter 200000`) must stay exactly as written above. If they change, older backups can no longer be decrypted.
