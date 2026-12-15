#!/bin/sh
set -eu
umask 077

: "${BACKUP_DB_PASSWORD:?Please provide the backup user password}"
printf '[client]\nuser=backup\npassword=%s\n' "$BACKUP_DB_PASSWORD" >/tmp/client.cnf
exec mysqldump --defaults-extra-file=/tmp/client.cnf --host=db \
  --single-transaction --no-tablespaces --set-gtid-purged=OFF \
  --skip-masking-policies prod
