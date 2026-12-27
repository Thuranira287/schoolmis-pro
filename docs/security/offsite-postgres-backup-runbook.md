# Encrypted off-site PostgreSQL backup runbook

**System:** School MIS Pro  
**Implementation branch:** `v2-19-development`  
**Status:** IMPLEMENTATION SCAFFOLD — DESTINATION AND CREDENTIALS CONFIGURED; NO LIVE PREFLIGHT, DUMP, OR UPLOAD VERIFIED  
**Owner:** Almark Tech Solutions  
**Initial execution:** Manual GitHub Actions dispatch only

## 1. Scope and exclusions

The workflow is designed to create a PostgreSQL custom-format logical dump of the explicitly configured `neondb` database, validate its archive structure with `pg_restore --list`, encrypt it client-side with age v1.4.0 post-quantum hybrid recipients, and upload only the ciphertext plus a non-sensitive manifest to a private Backblaze B2 S3-compatible bucket.

This is a database backup, not a complete School MIS Pro disaster-recovery package. It does not back up:
- local IndexedDB/SQLite data on school devices;
- Electron user-data folders or local Electron backup files;
- Android application-private device data;
- external files or object stores not represented in PostgreSQL;
- Neon project settings, branch configuration, provider snapshots, or PITR history;
- cluster-global PostgreSQL roles and grants (the dump uses `--no-owner --no-acl`).

Application code, required roles/grants, secrets, encryption identities, uploaded files, and provider configuration need separate recovery procedures.

## 2. Branch and dispatch governance

- All implementation and integration changes target `v2-19-development`. Do not use `master` as a development base.
- The backup workflow is intentionally stored on the development branch.
- GitHub only exposes a `workflow_dispatch` workflow for manual launch when its workflow file is present on the repository's default branch. The repository currently defaults to `master`, which is intentionally not being changed during development.
- Therefore, do not attempt a live dispatch while this workflow exists only on `v2-19-development`. After full project verification, the owner may explicitly approve the planned final replacement of `master` with the verified development branch. The workflow can then be dispatched with `v2-19-development` selected as its ref.
- This workflow runs jobs only when the selected ref is exactly `v2-19-development`.
- The workflow has separate booleans for connection-only preflight and live backup. The live backup job always runs the read-only connection/permission preflight again before `pg_dump`.
- PRs remain draft until the owner explicitly approves a merge. No workflow dispatch, database dump, or upload is authorized by the presence of this scaffold.

## 3. Security model

- Use the dedicated direct (non-pooled) Neon connection string for `schoolmis_backup_reader` in GitHub Environment secret `BACKUP_DATABASE_URL`.
- The preflight verifies exact host/database/role identity, TLS, non-superuser and restricted role attributes, no inherited role memberships, `BYPASSRLS`, database CONNECT, no database CREATE, USAGE without CREATE on every non-system schema, at least one non-system table, SELECT on all non-system tables/views/sequences, and no table or sequence write privileges. It fails closed if the target contains no non-system tables.
- `BYPASSRLS` is required for a complete logical backup of tenant data protected by existing RLS. It must not be replaced by changes to application RLS policies.
- The preflight performs read-only catalog and privilege queries only. It does not change roles, grants, schemas, data, or RLS policies.
- The backup script independently checks the direct endpoint, database, exact backup role, mandatory TLS, and post-quantum recipient format. The workflow repeats the live connection preflight immediately before a dump.
- The workflow never prints the connection string or private encryption identity. The PostgreSQL URI is passed through the process environment rather than as a command-line argument.
- Client-side encryption with age is mandatory. Only the public `age1pq1...` recipient is stored as an Environment variable. Keep the matching private identity offline in secure, separately backed-up custody. Never store it in the repository, GitHub variables/secrets, or chat.
- The B2 application key is bucket- and prefix-restricted and write-only. It must not have delete, bucket-administration, lifecycle, retention, or legal-hold permissions. The backup script never deletes or prunes remote objects.
- Backblaze documents that a bucket-restricted S3-compatible application key needs `listAllBucketNames` for bucket-list/HeadBucket and some SDK integration behavior. The owner deliberately left that capability disabled. To preserve this least-privilege setting, the uploader uses direct S3 `PutObject` for smaller objects and explicit `CreateMultipartUpload`, `UploadPart`, `CompleteMultipartUpload`, and failure-only `AbortMultipartUpload` calls for larger objects; it does not issue bucket listing, HeadBucket, object listing, or multipart listing calls. Backblaze documents `writeFiles` as allowing large-file upload operations, including start/upload-part/finish/cancel. The exact configured key and AWS CLI behavior still require a controlled upload test before the first backup. Do not enable `listAllBucketNames` or broaden key permissions merely to make a failed test pass; diagnose the exact denied operation first.
- The GitHub Environment currently has the required secrets/variables configured by the owner. Independent required-reviewer protection has not been verified.

## 4. GitHub Environment configuration

Environment name: `offsite-backup`.

Variables configured by the owner:
- `BACKUP_EXPECTED_HOST` — exact direct Neon hostname.
- `BACKUP_EXPECTED_DATABASE` — `neondb`.
- `BACKUP_AGE_RECIPIENT` — post-quantum age public recipient.
- `BACKUP_S3_ENDPOINT` — regional HTTPS S3-compatible endpoint.
- `BACKUP_S3_BUCKET` — private bucket name.
- `BACKUP_S3_REGION` — provider region.
- `BACKUP_S3_PREFIX` — `schoolmis-pro/postgres`.

Secrets configured by the owner:
- `BACKUP_DATABASE_URL` — direct Neon connection URI for `schoolmis_backup_reader`.
- `BACKUP_S3_ACCESS_KEY_ID` — restricted B2 application key ID.
- `BACKUP_S3_SECRET_ACCESS_KEY` — matching B2 application key.

Never paste these values into chat, commit them, put them in repository files, or print them in workflow logs.

## 5. Storage destination and retention

The owner provisioned a private Backblaze B2 bucket with provider-managed encryption and a write-only application key restricted to the backup prefix. The key has no delete permission. Object Lock is disabled. The bucket was configured to keep all versions; no expiry/lifecycle duration has been approved or configured.

Before the first live upload:
1. Verify bucket privacy, endpoint, region, prefix restriction, and encryption settings.
2. Confirm the configured bucket-restricted write-only key can perform direct PutObject and multipart create/upload/complete operations without `listAllBucketNames`, delete, or bucket-administration permissions.
3. Verify the uploaded object can be independently inspected by a separate read-only credential.
4. Record the bucket ID, lifecycle/versioning semantics, key scopes, and access principals in the external backup copy register.
5. Do not guess a retention duration. Reconcile recovery objectives, legal holds, and statutory/contractual requirements first.

The write-only workflow key is not a restore credential. A separate read-only restore key has not yet been provisioned.

## 6. Backup object and manifest

Each run creates unique object names under `schoolmis-pro/postgres/YYYY/MM/DD/`. The dump is PostgreSQL custom format, created with `--no-owner --no-acl`, validated with `pg_restore --list`, and encrypted with age before upload.

The manifest records UTC creation time, database name, pg_dump version, dump format, encryption type, object key, encrypted-object SHA-256 digest, encrypted byte count, and workflow run ID. It contains no database rows, connection string, password, or private key.

The encrypted object uploads first and the manifest second. If manifest upload fails, an encrypted object may remain without its companion manifest. Investigate the failed run before retrying. Unique run identifiers prevent ordinary retries from overwriting earlier objects.

## 7. Restore and recovery verification

A successful upload is not proof of recoverability. Before accepting the backup process:
1. Retrieve a selected encrypted object with the separately held read-only restore credential.
2. Verify its SHA-256 digest against the manifest.
3. Decrypt it using the offline age private identity.
4. Restore into a disposable, isolated PostgreSQL instance or non-production Neon branch.
5. Verify schemas, tables, constraints, indexes, expected row counts, required extensions/roles, and application startup using approved test data.
6. Record restore duration, failures, evidence digests, and recovery steps.
7. Never restore into production or overwrite production data during a test.

No restore credential has been provisioned and no restore test has been performed.

## 8. Initial execution gates

Do not run the live backup until all are satisfied:
- The workflow has become dispatchable only after its presence on the repository default branch following the owner's separately approved final branch promotion.
- The development branch and all relevant application/backend checks are verified.
- The connection-only preflight passes against the direct Neon endpoint and confirms a non-empty expected application table inventory.
- The backup role has read access to every non-system schema and no write privileges; any missing grants must be reviewed separately and must not be auto-corrected by the workflow.
- The age recipient is validated by age v1.4.0 and the matching private identity is safely held offline.
- The B2 upload key passes controlled small and multipart upload tests with no delete capability.
- Bucket privacy, encryption, lifecycle/retention status, and recovery access are documented.
- The owner explicitly approves the first live backup dispatch.

Read-only Neon catalog inspection was performed as `schoolmis_backup_reader` against the configured `neondb` target on 27 December 2026. It confirmed the role attributes and effective privileges, but found zero non-system tables, zero sequences, and one non-system schema (`public`). This does not match the application schema tracked on `v2-19-development`: `server/db/schema.sql` defines the School MIS Pro tenant, user, student, teacher, marks, attendance, and other application tables, and the repository contains dated database migrations. The configured database therefore appears not to be the populated application database. The automated preflight now refuses to proceed when no non-system tables exist. Confirm that this is the intended School MIS Pro database or identify the correct database endpoint before any backup attempt. No workflow preflight, database dump, encryption of production data, object-storage upload, restore, migration, or database mutation has been performed.

## 9. Existing local backup mechanisms

The repository also contains local Electron backup and local PostgreSQL backup mechanisms. They are not substitutes for this centralised off-site database backup:
- Electron local exports do not cover every school device.
- Device-local IndexedDB/SQLite data is outside the PostgreSQL dump.
- Local backup retention and encryption behavior require separate review.

Do not change those mechanisms as part of this off-site backup integration without a separate review.

## 10. Current evidence status

| Control | Status |
|---|---|
| Dedicated Neon backup role | Created and owner-verified; read-only live catalog inspection confirms expected attributes and no direct role memberships |
| Direct Neon connection secret | Configured by owner; not tested by workflow |
| All-schema read-only privileges | Read-only live catalog inspection: no missing schema/table/sequence reads and no write privileges; workflow preflight not run |
| Private B2 bucket | Provisioned by owner |
| B2 provider-side encryption | Enabled by owner |
| B2 write-only upload key | Provisioned by owner; small/multipart upload not tested |
| Age v1.4.0 post-quantum key pair | Generated by owner; live encryption/decryption not tested |
| GitHub Environment | Configured by owner; reviewer protection not verified |
| Backup CI | Isolated tests only; CI does not access production services |
| Non-system application tables in configured Neon target | **0 observed**; target identity must be confirmed before any backup |\n| First encrypted backup | Not created |
| Restore credential | Not created |
| Restore test | Not performed |
| Retention/lifecycle duration | Not approved/configured |
