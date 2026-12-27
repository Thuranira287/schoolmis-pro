#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required_vars=(BACKUP_DATABASE_URL BACKUP_EXPECTED_HOST BACKUP_EXPECTED_DATABASE)
for name in "${required_vars[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Required environment variable is missing: %s\n' "$name" >&2
    exit 2
  fi
done

command -v psql >/dev/null || { echo "psql is required" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 2; }

python3 <<'PY'
import os
from urllib.parse import urlparse, unquote, parse_qs

parsed = urlparse(os.environ["BACKUP_DATABASE_URL"])
if parsed.scheme not in ("postgres", "postgresql") or not parsed.hostname:
    raise SystemExit("BACKUP_DATABASE_URL must be a PostgreSQL URI")
if parsed.hostname.lower() != os.environ["BACKUP_EXPECTED_HOST"].lower():
    raise SystemExit("Database host does not match BACKUP_EXPECTED_HOST")
if "-pooler" in parsed.hostname.lower():
    raise SystemExit("Use Neon's direct (non-pooled) endpoint")
if unquote(parsed.path.lstrip("/")) != os.environ["BACKUP_EXPECTED_DATABASE"]:
    raise SystemExit("Database name does not match BACKUP_EXPECTED_DATABASE")
if unquote(parsed.username or "") != "schoolmis_backup_reader":
    raise SystemExit("Connection must use schoolmis_backup_reader")
sslmode = parse_qs(parsed.query).get("sslmode", [""])[0].lower()
if sslmode not in ("require", "verify-ca", "verify-full"):
    raise SystemExit("Connection URI must explicitly require TLS")
PY

export PGSSLMODE="${PGSSLMODE:-require}"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}"
export PGAPPNAME="schoolmis-offsite-backup-preflight"

QUERY="
SELECT
  current_database(),
  current_user,
  r.rolsuper::text,
  r.rolbypassrls::text,
  has_database_privilege(current_user, current_database(), 'CONNECT')::text,
  has_database_privilege(current_user, current_database(), 'CREATE')::text,
  has_schema_privilege(current_user, 'public', 'USAGE')::text,
  has_schema_privilege(current_user, 'public', 'CREATE')::text,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
     AND NOT has_table_privilege(current_user, c.oid, 'SELECT')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'S'
     AND NOT has_sequence_privilege(current_user, c.oid, 'SELECT')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
     AND (has_table_privilege(current_user, c.oid, 'INSERT')
       OR has_table_privilege(current_user, c.oid, 'UPDATE')
       OR has_table_privilege(current_user, c.oid, 'DELETE')
       OR has_table_privilege(current_user, c.oid, 'TRUNCATE')))
FROM pg_roles r
WHERE r.rolname = current_user;
"

echo "Checking the configured Neon connection (no dump or upload will be performed)"
RESULT="$(psql --no-password --dbname="$BACKUP_DATABASE_URL" --no-psqlrc --tuples-only --no-align --field-separator='|' --set=ON_ERROR_STOP=1 --command="$QUERY")" || {
  echo "PostgreSQL connection or read-only verification failed" >&2
  exit 1
}

IFS='|' read -r db role is_super bypass_rls can_connect can_create_db public_usage public_create unreadable_tables unreadable_sequences writable_tables <<< "$RESULT"

if [[ "$db" != "$BACKUP_EXPECTED_DATABASE" || "$role" != "schoolmis_backup_reader" ]]; then
  echo "Connected database or role does not match the expected identity" >&2
  exit 1
fi
if [[ "$is_super" != "f" || "$bypass_rls" != "t" || "$can_connect" != "true" && "$can_connect" != "t" ]]; then
  echo "Backup role attributes or database CONNECT permission are incorrect" >&2
  exit 1
fi
if [[ "$can_create_db" != "false" && "$can_create_db" != "f" || "$public_usage" != "true" && "$public_usage" != "t" || "$public_create" != "false" && "$public_create" != "f" ]]; then
  echo "Backup role has unexpected database or schema privileges" >&2
  exit 1
fi
if [[ "$unreadable_tables" != "0" || "$unreadable_sequences" != "0" || "$writable_tables" != "0" ]]; then
  echo "Backup role does not meet the expected read-only table/sequence permissions" >&2
  exit 1
fi

echo "Preflight passed: database identity, dedicated role, RLS bypass, and public-schema read-only permissions verified."
echo "No database dump, encryption, or object-storage operation was performed."
