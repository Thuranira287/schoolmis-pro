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
# Keep credentials out of the psql process argument list.
export PGDATABASE="$BACKUP_DATABASE_URL"

QUERY="
SELECT
  current_database(),
  current_user,
  r.rolsuper::text,
  r.rolcreatedb::text,
  r.rolcreaterole::text,
  r.rolreplication::text,
  r.rolcanlogin::text,
  r.rolbypassrls::text,
  (SELECT count(*) FROM pg_auth_members m WHERE m.member = r.oid),
  has_database_privilege(current_user, current_database(), 'CONNECT')::text,
  has_database_privilege(current_user, current_database(), 'CREATE')::text,
  (SELECT count(*) FROM pg_namespace n
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND NOT has_schema_privilege(current_user, n.oid, 'USAGE')),
  (SELECT count(*) FROM pg_namespace n
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND has_schema_privilege(current_user, n.oid, 'CREATE')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND c.relkind IN ('r','p')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND c.relkind IN ('r','p','v','m','f')
     AND NOT has_table_privilege(current_user, c.oid, 'SELECT')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND c.relkind = 'S'
     AND NOT has_sequence_privilege(current_user, c.oid, 'SELECT')),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND c.relkind IN ('r','p','v','m','f')
     AND (has_table_privilege(current_user, c.oid, 'INSERT')
       OR has_table_privilege(current_user, c.oid, 'UPDATE')
       OR has_table_privilege(current_user, c.oid, 'DELETE')
       OR has_table_privilege(current_user, c.oid, 'TRUNCATE'))),
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
     AND c.relkind = 'S'
     AND (has_sequence_privilege(current_user, c.oid, 'USAGE')
       OR has_sequence_privilege(current_user, c.oid, 'UPDATE')))
FROM pg_roles r
WHERE r.rolname = current_user;
"

echo "Checking the configured Neon connection (read-only catalog queries only)"
RESULT="$(psql --no-password --no-psqlrc --tuples-only --no-align --field-separator='|' --set=ON_ERROR_STOP=1 --command="$QUERY")" || {
  echo "PostgreSQL connection or read-only verification failed" >&2
  exit 1
}

IFS='|' read -r db role is_super can_create_db_role can_create_role can_replicate can_login bypass_rls role_memberships can_connect can_create_database schemas_without_usage schemas_with_create non_system_tables unreadable_tables unreadable_sequences writable_tables writable_sequences <<< "$RESULT"

if [[ "$db" != "$BACKUP_EXPECTED_DATABASE" || "$role" != "schoolmis_backup_reader" ]]; then
  echo "Connected database or role does not match the expected identity" >&2
  exit 1
fi
if [[ "$is_super" != "false" || "$can_create_db_role" != "false" || "$can_create_role" != "false" || "$can_replicate" != "false" || "$can_login" != "true" || "$bypass_rls" != "true" || "$role_memberships" != "0" || "$can_connect" != "true" ]]; then
  echo "Backup role attributes or database CONNECT permission are incorrect" >&2
  exit 1
fi
if [[ "$can_create_database" != "false" || "$schemas_without_usage" != "0" || "$schemas_with_create" != "0" ]]; then
  echo "Backup role has unexpected database or schema privileges" >&2
  exit 1
fi
if [[ "$non_system_tables" == "0" ]]; then
  echo "The target database has no non-system tables; verify that this is the intended School MIS Pro database before backup." >&2
  exit 1
fi
if [[ "$unreadable_tables" != "0" || "$unreadable_sequences" != "0" || "$writable_tables" != "0" || "$writable_sequences" != "0" ]]; then
  echo "Backup role does not meet the expected all-schema read-only permissions" >&2
  exit 1
fi

echo "Preflight passed: exact database identity, restricted BYPASSRLS role, and all non-system schema read-only permissions verified."
echo "No database dump, encryption, or object-storage operation was performed."
