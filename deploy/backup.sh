#!/usr/bin/env bash
# Daily backup of the database and the uploaded files (installed in cron by setup-server.sh).
# Keeps the newest 14. A backup that stays on the same server is not enough: copy it elsewhere regularly.
set -euo pipefail

BACKUP_DIR=/var/backups/almacaprina
FILES_DIR=/var/lib/almacaprina/files
KEEP=14
STAMP=$(date +%F_%H%M)

umask 077
mkdir -p "$BACKUP_DIR"
sudo -u postgres pg_dump --format=custom almacaprina > "$BACKUP_DIR/db_$STAMP.dump"
tar -czf "$BACKUP_DIR/files_$STAMP.tar.gz" -C "$FILES_DIR" .

for prefix in db_ files_; do
  ls -1t "$BACKUP_DIR/$prefix"* | tail -n +$((KEEP + 1)) | xargs -r rm --
done
echo "$(date -Is) backup $STAMP done"
