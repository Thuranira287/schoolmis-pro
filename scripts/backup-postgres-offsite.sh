#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required_vars=(BACKUP_DATABASE_URL BACKUP_EXPECTED_HOST BACKUP_EXPECTED_DATABASE BACKUP_AGE_RECIPIENT BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_REGION AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY)
for name in "${required_vars[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Required environment variable is missing: %s\n' "$name" >&2
    exit 2
  fi
done

for command_name in pg_dump pg_restore age aws python3; do
  command -v "$command_name" >/dev/null || { printf '%s is required\n' "$command_name" >&2; exit 2; }
done

python3 <<'PY'
import os
from urllib.parse import urlparse, unquote, parse_qs

parsed = urlparse(os.environ["BACKUP_DATABASE_URL"])
if parsed.scheme not in ("postgres", "postgresql") or not parsed.hostname:
    raise SystemExit("BACKUP_DATABASE_URL must be a PostgreSQL URI")
if parsed.hostname.lower() != os.environ["BACKUP_EXPECTED_HOST"].lower():
    raise SystemExit("Database host does not match BACKUP_EXPECTED_HOST")
if "-pooler" in parsed.hostname.lower():
    raise SystemExit("Use Neon's direct (non-pooled) endpoint for pg_dump")
if unquote(parsed.path.lstrip("/")) != os.environ["BACKUP_EXPECTED_DATABASE"]:
    raise SystemExit("Database name does not match BACKUP_EXPECTED_DATABASE")
if unquote(parsed.username or "") != "schoolmis_backup_reader":
    raise SystemExit("Connection must use schoolmis_backup_reader")
sslmode = parse_qs(parsed.query).get("sslmode", [""])[0].lower()
if sslmode not in ("require", "verify-ca", "verify-full"):
    raise SystemExit("Database URI must explicitly require TLS")
recipient = os.environ["BACKUP_AGE_RECIPIENT"]
if not recipient.startswith("age1pq1") or len(recipient) < 100:
    raise SystemExit("BACKUP_AGE_RECIPIENT must be a post-quantum age1pq1 recipient")
endpoint = urlparse(os.environ["BACKUP_S3_ENDPOINT"])
if endpoint.scheme != "https" or not endpoint.netloc:
    raise SystemExit("BACKUP_S3_ENDPOINT must be an HTTPS endpoint")
bucket = os.environ["BACKUP_S3_BUCKET"]
if not bucket or "/" in bucket or bucket.startswith("-"):
    raise SystemExit("BACKUP_S3_BUCKET must be a bucket name, not a path")
prefix = (os.environ.get("BACKUP_S3_PREFIX") or "schoolmis-pro/postgres").strip("/")
if not prefix or any(part in ("", ".", "..") for part in prefix.split("/")):
    raise SystemExit("BACKUP_S3_PREFIX contains an unsafe path segment")
PY

export PGSSLMODE=require
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}"
export PGAPPNAME="schoolmis-offsite-backup"
# Avoid exposing the database URI in pg_dump's process argument list.
export PGDATABASE="$BACKUP_DATABASE_URL"
export AWS_EC2_METADATA_DISABLED=true
export AWS_DEFAULT_REGION="$BACKUP_S3_REGION"

# Validate the recipient before opening a database connection or creating a dump.
printf '' | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" >/dev/null

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_ID="${GITHUB_RUN_ID:-local-$$}-${GITHUB_RUN_ATTEMPT:-1}"
if [[ ! "$RUN_ID" =~ ^[A-Za-z0-9._-]+$ ]]; then echo "Invalid workflow run identifier" >&2; exit 2; fi
PREFIX="${BACKUP_S3_PREFIX:-schoolmis-pro/postgres}"
PREFIX="${PREFIX#/}"; PREFIX="${PREFIX%/}"
OBJECT_BASE="$PREFIX/$(date -u +%Y/%m/%d)/schoolmis-${BACKUP_EXPECTED_DATABASE}-${STAMP}-${RUN_ID}"
OBJECT_KEY="${OBJECT_BASE}.dump.age"
MANIFEST_KEY="${OBJECT_BASE}.manifest.json"
TMP_DIR="$(mktemp -d "${RUNNER_TEMP:-/tmp}/schoolmis-offsite-backup.XXXXXX" | tr -d '\r')"
cleanup() { rm -rf -- "$TMP_DIR"; }
trap cleanup EXIT INT TERM
PLAIN_DUMP="$TMP_DIR/database.dump"
ENCRYPTED_DUMP="$TMP_DIR/database.dump.age"
MANIFEST="$TMP_DIR/manifest.json"

echo "Creating PostgreSQL custom-format dump (database name only: $BACKUP_EXPECTED_DATABASE)"
pg_dump --no-password --format=custom --compress=9 --no-owner --no-acl --file="$PLAIN_DUMP"
test -s "$PLAIN_DUMP"
pg_restore --list "$PLAIN_DUMP" >/dev/null

echo "Encrypting backup with the configured post-quantum age recipient"
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$ENCRYPTED_DUMP" "$PLAIN_DUMP"
test -s "$ENCRYPTED_DUMP"
ENCRYPTED_SHA256="$(sha256sum < "$ENCRYPTED_DUMP" | awk '{print $1}')"
ENCRYPTED_BYTES="$(wc -c < "$ENCRYPTED_DUMP" | tr -d ' ')"
PG_DUMP_VERSION="$(pg_dump --version)"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export ENCRYPTED_SHA256 ENCRYPTED_BYTES PG_DUMP_VERSION CREATED_AT
export BACKUP_EXPECTED_DATABASE OBJECT_KEY RUN_ID MANIFEST_PATH="$MANIFEST"

python3 <<'PY'
import json, os
manifest = {
    "format": "school-mis-pro-postgres-backup-manifest/v1",
    "created_at_utc": os.environ["CREATED_AT"],
    "database_name": os.environ["BACKUP_EXPECTED_DATABASE"],
    "dump_tool": os.environ["PG_DUMP_VERSION"],
    "dump_format": "postgresql-custom",
    "client_side_encryption": "age",
    "age_recipient_type": "post-quantum-hybrid-ml-kem-768-x25519",
    "encrypted_object_key": os.environ["OBJECT_KEY"],
    "encrypted_sha256": os.environ["ENCRYPTED_SHA256"],
    "encrypted_bytes": int(os.environ["ENCRYPTED_BYTES"]),
    "workflow_run_id": os.environ["RUN_ID"],
}
with open(os.environ["MANIFEST_PATH"], "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2, sort_keys=True)
    f.write("\n")
PY

# Use S3 API object operations directly. Do not call ListBuckets, HeadBucket,
# ListObjects, or ListMultipartUploads: the bucket-restricted B2 key has
# listAllBucketNames disabled by design. Multipart uploads use only create,
# upload-part, complete, and (on failure) abort operations.
upload_s3_object() {
  local source_file="$1"
  local object_key="$2"
  local content_type="$3"
  export UPLOAD_SOURCE_FILE="$source_file"
  export UPLOAD_OBJECT_KEY="$object_key"
  export UPLOAD_CONTENT_TYPE="$content_type"
  python3 <<'PY'
import json, math, os, shutil, subprocess, sys, tempfile
from pathlib import Path

endpoint = os.environ["BACKUP_S3_ENDPOINT"]
region = os.environ["BACKUP_S3_REGION"]
bucket = os.environ["BACKUP_S3_BUCKET"]
key = os.environ["UPLOAD_OBJECT_KEY"]
source = Path(os.environ["UPLOAD_SOURCE_FILE"])
content_type = os.environ["UPLOAD_CONTENT_TYPE"]
size = source.stat().st_size
threshold = int(os.environ.get("BACKUP_S3_MULTIPART_THRESHOLD_BYTES", str(5 * 1024**3)))
part_size = int(os.environ.get("BACKUP_S3_MULTIPART_PART_SIZE_BYTES", str(128 * 1024**2)))
part_size = max(part_size, 5 * 1024**2)
part_size = math.ceil(part_size / (1024**2)) * (1024**2)
if threshold < 1 or part_size < 5 * 1024**2:
    raise SystemExit("Invalid S3 multipart configuration")

base = ["aws", "s3api"]
common = ["--endpoint-url", endpoint, "--region", region, "--no-cli-pager", "--output", "json"]

def call(args):
    command = base + args + common
    if os.name == "nt":
        # Use Git for Windows Bash explicitly. The Windows runner's bare
        # "bash" command may resolve to the WSL launcher, which has no distro.
        git_bash = shutil.which("bash.exe")
        if not git_bash:
            candidate = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Git" / "bin" / "bash.exe"
            if candidate.is_file():
                git_bash = str(candidate)
        if not git_bash:
            raise RuntimeError("Git for Windows Bash was not found")
        aws_binary = os.environ.get("SCHOOLMIS_AWS_BIN", "").strip()
        if not aws_binary:
            resolved = subprocess.run(
                [git_bash, "-c", "command -v aws"],
                text=True, capture_output=True, env=os.environ
            )
            aws_binary = resolved.stdout.strip()
            if resolved.returncode or not aws_binary:
                raise RuntimeError("AWS CLI executable was not found")
        result = subprocess.run(
            [git_bash, "-c", 'aws_bin="$(cygpath -u "$SCHOOLMIS_AWS_BIN")"; for name in AWS_CALL_LOG AWS_CAPTURE_MANIFEST RUNNER_TEMP; do if [[ -n "${!name:-}" ]]; then printf -v "$name" "%s" "$(cygpath -u "${!name}")"; export "$name"; fi; done; converted=(); while (($#)); do case "$1" in --body) converted+=("$1" "$(cygpath -u "$2")"); shift 2 ;; --multipart-upload) converted+=("$1" "file://$(cygpath -u "${2#file://}")"); shift 2 ;; *) converted+=("$1"); shift ;; esac; done; if [[ "$aws_bin" == *.exe || "$aws_bin" == *.cmd || "$aws_bin" == *.bat ]]; then exec "$aws_bin" s3api "${converted[@]}"; else exec bash "$aws_bin" s3api "${converted[@]}"; fi', "schoolmis-aws", *args, *common],
            env={**os.environ, "SCHOOLMIS_AWS_BIN": aws_binary},
            text=True, capture_output=True
        )
    else:
        result = subprocess.run(command, text=True, capture_output=True)
    if result.returncode:
        # Test mode is enabled only by isolated fixtures with fake credentials
        # and a local AWS shim; production logs never expose provider output.
        if os.environ.get("SCHOOLMIS_AWS_TEST_MODE") == "1":
            sys.stderr.write((result.stderr or result.stdout)[-2000:])
        sys.stderr.write("Backblaze S3 object operation failed (AWS CLI exit "
                         + str(result.returncode) + "). Check the action log's "
                         "sanitized provider error and key capabilities.\\n")
        raise RuntimeError("S3 operation failed")
    return result.stdout

if size <= threshold:
    call(["put-object", "--bucket", bucket, "--key", key,
          "--body", str(source), "--content-type", content_type])
    print("Uploaded object using S3 PutObject.")
    raise SystemExit(0)

part_count = math.ceil(size / part_size)
if part_count > 10000:
    part_size = math.ceil(size / 10000 / (1024**2)) * (1024**2)
    part_count = math.ceil(size / part_size)
if part_count > 10000 or part_size > 5 * 1024**3:
    raise SystemExit("Encrypted backup exceeds supported multipart object limits")

created = json.loads(call(["create-multipart-upload", "--bucket", bucket,
                           "--key", key, "--content-type", content_type]))
upload_id = created["UploadId"]
parts = []
try:
    with tempfile.TemporaryDirectory(prefix="schoolmis-b2-part-") as tmp:
        with source.open("rb") as src:
            for number in range(1, part_count + 1):
                part_path = Path(tmp) / ("part-%05d" % number)
                remaining = min(part_size, size - (number - 1) * part_size)
                with part_path.open("wb") as out:
                    while remaining:
                        chunk = src.read(min(8 * 1024**2, remaining))
                        if not chunk:
                            raise RuntimeError("Unexpected end of encrypted backup")
                        out.write(chunk)
                        remaining -= len(chunk)
                uploaded = json.loads(call([
                    "upload-part", "--bucket", bucket, "--key", key,
                    "--part-number", str(number), "--upload-id", upload_id,
                    "--body", str(part_path)
                ]))
                parts.append({"ETag": uploaded["ETag"], "PartNumber": number})
    completion = json.dumps({"Parts": parts}, separators=(",", ":"))
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".json", delete=False) as f:
        f.write(completion)
        completion_path = f.name
    try:
        call(["complete-multipart-upload", "--bucket", bucket, "--key", key,
              "--upload-id", upload_id, "--multipart-upload", "file://" + completion_path])
    finally:
        os.unlink(completion_path)
except Exception:
    try:
        call(["abort-multipart-upload", "--bucket", bucket, "--key", key,
              "--upload-id", upload_id])
    except Exception:
        pass
    raise
print("Uploaded object using S3 multipart operations (%d parts)." % part_count)
PY
}

echo "Uploading encrypted backup to the configured private object-storage bucket"
upload_s3_object "$ENCRYPTED_DUMP" "$OBJECT_KEY" "application/octet-stream"
upload_s3_object "$MANIFEST" "$MANIFEST_KEY" "application/json"

echo "Encrypted backup and manifest uploaded."
echo "Backup object: s3://$BACKUP_S3_BUCKET/$OBJECT_KEY"
echo "Manifest object: s3://$BACKUP_S3_BUCKET/$MANIFEST_KEY"
echo "Encrypted SHA-256: $ENCRYPTED_SHA256"
