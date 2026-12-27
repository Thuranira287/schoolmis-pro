#!/usr/bin/env bash
# Create an encrypted PostgreSQL logical backup and upload it to a private
# S3-compatible bucket. This script never prunes or deletes remote objects.
set -Eeuo pipefail
umask 077

required_vars=(
  BACKUP_DATABASE_URL
  BACKUP_EXPECTED_DATABASE
  BACKUP_AGE_RECIPIENT
  BACKUP_S3_ENDPOINT
  BACKUP_S3_BUCKET
  BACKUP_S3_REGION
  AWS_ACCESS_KEY_ID
  AWS_SECRET_ACCESS_KEY
)
for name in "${required_vars[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Required environment variable is missing: %s\n' "$name" >&2
    exit 2
  fi
done

command -v pg_dump >/dev/null || { echo "pg_dump is required" >&2; exit 2; }
command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 2; }
command -v age >/dev/null || { echo "age is required" >&2; exit 2; }
command -v aws >/dev/null || { echo "AWS CLI is required" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 2; }

# Validate the target and refuse pooled PostgreSQL endpoints. Dumps require a
# direct PostgreSQL connection; do not print the URL or its parsed components.
python3 <<'PY'
import os
from urllib.parse import urlparse, unquote

url = os.environ["BACKUP_DATABASE_URL"]
parsed = urlparse(url)
if parsed.scheme not in ("postgres", "postgresql") or not parsed.hostname:
    raise SystemExit("BACKUP_DATABASE_URL must be a PostgreSQL URI")
if "-pooler" in parsed.hostname:
    raise SystemExit("Use Neon's direct (non-pooled) endpoint for pg_dump")
database = unquote(parsed.path.lstrip("/"))
if not database or database != os.environ["BACKUP_EXPECTED_DATABASE"]:
    raise SystemExit("Database name does not match BACKUP_EXPECTED_DATABASE")
if parsed.query:
    from urllib.parse import parse_qs
    sslmode = parse_qs(parsed.query).get("sslmode", [""])[0].lower()
    if sslmode and sslmode not in ("require", "verify-ca", "verify-full"):
        raise SystemExit("Database URI must not disable TLS")
recipient = os.environ["BACKUP_AGE_RECIPIENT"]
if not recipient.startswith("age1") or len(recipient) < 20:
    raise SystemExit("BACKUP_AGE_RECIPIENT is not a valid age recipient")
endpoint = urlparse(os.environ["BACKUP_S3_ENDPOINT"])
if endpoint.scheme != "https" or not endpoint.netloc:
    raise SystemExit("BACKUP_S3_ENDPOINT must be an HTTPS endpoint")
bucket = os.environ["BACKUP_S3_BUCKET"]
if not bucket or "/" in bucket or bucket.startswith("-"):
    raise SystemExit("BACKUP_S3_BUCKET must be a bucket name, not a path")
prefix = os.environ.get("BACKUP_S3_PREFIX", "schoolmis-pro/postgres").strip("/")
if any(part in ("", ".", "..") for part in prefix.split("/")):
    raise SystemExit("BACKUP_S3_PREFIX contains an unsafe path segment")
PY

export PGSSLMODE="${PGSSLMODE:-require}"
export AWS_EC2_METADATA_DISABLED=true
export AWS_DEFAULT_REGION="$BACKUP_S3_REGION"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_ID="${GITHUB_RUN_ID:-local-$$}"
if [[ ! "$RUN_ID" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Invalid workflow run identifier" >&2
  exit 2
fi
PREFIX="${BACKUP_S3_PREFIX:-schoolmis-pro/postgres}"
PREFIX="${PREFIX#/}"
PREFIX="${PREFIX%/}"
OBJECT_BASE="$PREFIX/$(date -u +%Y/%m/%d)/schoolmis-${BACKUP_EXPECTED_DATABASE}-${STAMP}-${RUN_ID}"
OBJECT_KEY="${OBJECT_BASE}.dump.age"
MANIFEST_KEY="${OBJECT_BASE}.manifest.json"

TMP_DIR="$(mktemp -d "${RUNNER_TEMP:-/tmp}/schoolmis-offsite-backup.XXXXXX")"
cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT INT TERM
PLAIN_DUMP="$TMP_DIR/database.dump"
ENCRYPTED_DUMP="$TMP_DIR/database.dump.age"
MANIFEST="$TMP_DIR/manifest.json"

echo "Creating PostgreSQL custom-format dump (database name only: $BACKUP_EXPECTED_DATABASE)"
pg_dump --no-password --format=custom --compress=9 --no-owner --no-acl \
  --dbname="$BACKUP_DATABASE_URL" --file="$PLAIN_DUMP"
test -s "$PLAIN_DUMP"

# Verify that pg_restore can read the archive before encrypting it.
pg_restore --list "$PLAIN_DUMP" >/dev/null

echo "Encrypting backup with the configured age public recipient"
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" \
  --output "$ENCRYPTED_DUMP" "$PLAIN_DUMP"
test -s "$ENCRYPTED_DUMP"

ENCRYPTED_SHA256="$(sha256sum "$ENCRYPTED_DUMP" | awk '{print $1}')"
ENCRYPTED_BYTES="$(wc -c < "$ENCRYPTED_DUMP" | tr -d ' ')"
PG_DUMP_VERSION="$(pg_dump --version)"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

export ENCRYPTED_SHA256 ENCRYPTED_BYTES PG_DUMP_VERSION CREATED_AT
export BACKUP_EXPECTED_DATABASE OBJECT_KEY RUN_ID
export MANIFEST_PATH="$MANIFEST"
python3 <<'PY'
import json
import os

manifest = {
    "format": "school-mis-pro-postgres-backup-manifest/v1",
    "created_at_utc": os.environ["CREATED_AT"],
    "database_name": os.environ["BACKUP_EXPECTED_DATABASE"],
    "dump_tool": os.environ["PG_DUMP_VERSION"],
    "dump_format": "postgresql-custom",
    "client_side_encryption": "age",
    "encrypted_object_key": os.environ["OBJECT_KEY"],
    "encrypted_sha256": os.environ["ENCRYPTED_SHA256"],
    "encrypted_bytes": int(os.environ["ENCRYPTED_BYTES"]),
    "workflow_run_id": os.environ["RUN_ID"],
}
with open(os.environ["MANIFEST_PATH"], "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2, sort_keys=True)
    f.write("\n")
PY

echo "Uploading encrypted backup to the configured private object-storage bucket"
aws s3 cp "$ENCRYPTED_DUMP" "s3://$BACKUP_S3_BUCKET/$OBJECT_KEY" \
  --endpoint-url "$BACKUP_S3_ENDPOINT" --region "$BACKUP_S3_REGION" \
  --content-type application/octet-stream --only-show-errors
aws s3 cp "$MANIFEST" "s3://$BACKUP_S3_BUCKET/$MANIFEST_KEY" \
  --endpoint-url "$BACKUP_S3_ENDPOINT" --region "$BACKUP_S3_REGION" \
  --content-type application/json --only-show-errors

echo "Encrypted backup and manifest uploaded."
echo "Backup object: s3://$BACKUP_S3_BUCKET/$OBJECT_KEY"
echo "Manifest object: s3://$BACKUP_S3_BUCKET/$MANIFEST_KEY"
echo "Encrypted SHA-256: $ENCRYPTED_SHA256"
