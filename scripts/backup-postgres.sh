#!/usr/bin/env bash
# Automated PostgreSQL backup for SchoolMIS Pro cloud API.
# Intended for cron: 0 2 * * * /path/to/scripts/backup-postgres.sh
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/school-mis-pro}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DIR="${BACKUP_ROOT}/${STAMP}"
mkdir -p "${DIR}"

# Dump outside the live data directory
pg_dump --format=custom --file="${DIR}/schoolmis.dump" "${DATABASE_URL}"

# Optional encryption (set BACKUP_GPG_RECIPIENT to a GPG key id/email)
if [[ -n "${BACKUP_GPG_RECIPIENT:-}" ]]; then
  gpg --batch --yes --encrypt -r "${BACKUP_GPG_RECIPIENT}" \
    --output "${DIR}/schoolmis.dump.gpg" "${DIR}/schoolmis.dump"
  shred -u "${DIR}/schoolmis.dump" 2>/dev/null || rm -f "${DIR}/schoolmis.dump"
fi

# Retention
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime +"${KEEP_DAYS}" -exec rm -rf {} +

echo "Backup complete: ${DIR}"
