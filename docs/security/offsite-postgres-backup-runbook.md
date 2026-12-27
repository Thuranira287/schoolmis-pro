# Encrypted off-site PostgreSQL backup runbook

**System:** School MIS Pro  
**Status:** IMPLEMENTATION SCAFFOLD — DESTINATION AND CONNECTION CONFIGURED; LIVE BACKUP NOT RUN  
**Owner:** Almark Tech Solutions  
**Technical representative:** Alexander Thuranira Zachary  
**Initial execution mode:** Manual GitHub Actions dispatch only

## 1. Scope and exclusions

This workflow creates a PostgreSQL custom-format logical dump of the explicitly configured database, validates that the dump is readable by `pg_restore --list`, encrypts it client-side with age, and uploads the ciphertext plus a non-sensitive manifest to a private S3-compatible object-storage bucket.

It does **not**:
- configure or prove a backup destination exists;
- create a bucket, credentials, lifecycle policy, or encryption key;
- create a schedule or automatically run against production;
- back up Neon project settings, branches, PITR history, or provider-managed snapshots;
- back up local/offline IndexedDB data on school devices, Electron user-data folders, or any external file/object store not represented in PostgreSQL;
- include PostgreSQL cluster-global roles or grants because the dump uses `--no-owner --no-acl`;
- verify a full restore or application-level consistency;
- delete or prune any remote object.

A PostgreSQL dump is a database backup, not a complete disaster-recovery package. Application code, required roles, secrets, encryption keys, uploaded files, and provider configuration require separate recovery procedures.

## 2. Security model

- The workflow is manual-only. A separate `preflight_only` dispatch option verifies the direct database connection and the dedicated role without running `pg_dump`, encryption, or object-storage commands. The live backup path remains separately gated by the `confirm_live_backup` boolean.
- GitHub requires a `workflow_dispatch` workflow file to exist on the repository default branch (`master`) before it can be launched from the Actions UI. Once it is available there, select `v2-19-development` as the dispatch ref.
- It runs only when dispatched against `v2-19-development`; dispatching from any other ref skips the job.
- The workflow runs in the GitHub Environment named `offsite-backup`. Configure that environment with required reviewers before adding production secrets.
- Use a dedicated direct (non-pooled) PostgreSQL connection string in the environment secret `BACKUP_DATABASE_URL`. Do not use a Neon API key. The connection-only preflight verifies the configured host/database, exact role name, non-superuser status, `BYPASSRLS`, database `CONNECT`, public-schema `USAGE`, readable public tables/sequences, and absence of database/schema creation or table write privileges. It does not dump data or contact object storage.
- The script refuses a hostname containing `-pooler`, checks the hostname against `BACKUP_EXPECTED_HOST`, checks the database name against `BACKUP_EXPECTED_DATABASE`, and requires HTTPS for the S3-compatible endpoint.
- TLS is required for PostgreSQL connections by default (`PGSSLMODE=require`).
- Client-side encryption with age is mandatory. The public recipient is a GitHub Environment variable; the matching private identity must be held offline in an approved secrets vault and must never be stored in this repository or the backup workflow.
- The object-storage access key is held as an Environment secret and should be restricted to the single bucket and the `schoolmis-pro/postgres/*` prefix. Grant only the upload operations required by the selected provider; do not grant bucket administration, public ACL, delete, or lifecycle-management permissions to the workflow key.
- The workflow does not upload plaintext dumps or GitHub Actions artifacts. The runner's temporary working directory is removed when the script exits.
- No remote deletion or retention pruning is performed by the script.

## 3. GitHub Environment configuration

Create/configure the repository Environment `offsite-backup` and require an independent reviewer for deployments to that environment where GitHub plan/settings permit. Protect `v2-19-development` against unreviewed changes before any production backup secret is made available to its workflow runs.

Add these **Environment variables**:
- `BACKUP_EXPECTED_HOST` — exact hostname from the direct Neon connection string; do not include a scheme, port, or path.
- `BACKUP_EXPECTED_DATABASE` — exact expected database name (for the current Neon project, expected value is `neondb`; verify before configuring).
- `BACKUP_AGE_RECIPIENT` — age public recipient, beginning with `age1`.
- `BACKUP_S3_ENDPOINT` — HTTPS S3-compatible endpoint URL.
- `BACKUP_S3_BUCKET` — private bucket name only, not a URL or path.
- `BACKUP_S3_REGION` — provider-required region/region alias.
- `BACKUP_S3_PREFIX` — optional object prefix; default is `schoolmis-pro/postgres`.

Add these **Environment secrets**:
- `BACKUP_DATABASE_URL` — Neon direct PostgreSQL connection string, never pooled.
- `BACKUP_S3_ACCESS_KEY_ID` — dedicated bucket/prefix-scoped upload key.
- `BACKUP_S3_SECRET_ACCESS_KEY` — matching secret key.

Do not paste any of these values into chat, commit them, put them in repository files, or print them in workflow logs.

## 4. Storage destination requirements

Before the first live run, provision an external object-storage bucket that is independent of the Neon project. Prefer a separate provider/account with separate administrator credentials. If using the same Cloudflare account as Pages, record that shared-account dependency and do not describe it as account-independent.

The bucket must:
1. Be private, with public access and anonymous listing disabled.
2. Have versioning enabled where supported.
3. Have an explicit lifecycle/retention policy approved by the custodian; do not rely on GitHub artifact expiry.
4. Use provider-side encryption at rest in addition to mandatory age client-side encryption where available.
5. Restrict the workflow credential to the backup prefix and upload-only operations. Keep a separate read-only restore credential outside GitHub Actions.
6. Record provider, account, region, bucket ID, lifecycle policy, versioning, access principals, key custodians, and deletion semantics in `external-backup-copy-register.md`.
7. Provide an independent way to inspect object existence, size, timestamps, and retention without granting delete rights to the backup workflow.

The workflow intentionally does not create or configure these resources. Bucket provisioning and credentials are separate owner-approved steps.

## 5. Backup object and manifest

Each run creates a unique key under `schoolmis-pro/postgres/YYYY/MM/DD/`. The object is a PostgreSQL custom-format dump encrypted with age (`.dump.age`). A companion JSON manifest records the UTC creation time, database name, pg_dump version, object key, encrypted-object SHA-256 digest, byte count, encryption format, and GitHub run ID. It contains no database rows, connection string, secret, or encryption key.

The script uploads the encrypted object first and the manifest second. If the manifest upload fails, an encrypted object may remain without a companion manifest; investigate that run before retrying. Unique names prevent a retry from overwriting a previous backup.

## 6. Restore and verification requirements

A successful upload is not proof of recoverability. Before the backup process is accepted:
1. Retrieve a selected encrypted object using the separately held read-only restore credential.
2. Verify its SHA-256 digest against the manifest.
3. Decrypt it using the offline age private identity.
4. Restore it into a disposable, isolated PostgreSQL 18 instance or Neon non-production branch created specifically for the test.
5. Verify schema, expected tables, constraints, indexes, row counts, and application startup using synthetic or approved test data.
6. Record restore duration, failures, required roles/extensions, and evidence digests.
7. Never point a restore test at production and never overwrite production data.

The current workflow only validates the dump archive structure before encryption. A separate restore-test workflow and its target must be designed and approved before automated restore testing is added.

## 7. Initial execution gates

Do not dispatch the workflow until all of the following are true:
- The destination bucket exists and is private.
- Bucket versioning and retention/lifecycle policy are configured and evidenced.
- The age key pair is generated; public recipient is configured as an Environment variable and private identity is stored offline.
- The dedicated direct Neon connection string is stored as an Environment secret and its host/database match the expected values.
- The upload credential is scoped to the target bucket/prefix and cannot delete objects or administer the bucket.
- The `offsite-backup` Environment is configured with required reviewer protection.
- The production branch is protected against unreviewed workflow changes.
- A reviewer approves the first manual production backup run.

Until these gates are satisfied, the workflow is an inactive scaffold and the external backup register must continue to say NOT CONFIGURED / NOT VERIFIED.

## 8. Retention and legal hold

Do not set a retention duration by guesswork. The interim custodian must reconcile operational recovery objectives, applicable statutory/contractual requirements, and legal holds before selecting lifecycle expiry. A legal hold must be independently verified; the backup workflow cannot infer that no hold exists.

The backup workflow must never delete, overwrite, or shorten retention of existing remote objects. Any later disposal mechanism requires a separate design, two-person approval, legal-hold check, and independently verified evidence.

## 9. Existing local backup mechanisms

The repository already contains:
- `electron/backup.js`, which writes local JSON exports under Electron's user-data backup directory and keeps up to 14 files;
- `scripts/backup-postgres.sh`, which writes a local custom-format dump, makes GPG encryption optional, and removes older local backup directories according to `KEEP_DAYS`.

These are not off-site backups. The local PostgreSQL script's optional encryption and local retention deletion behavior have not been changed by this implementation. Review them separately before using them for production data. Local Electron backups do not cover all school devices or provide centralised off-site recovery.

## 10. Evidence and operational status

| Control | Current status |
|---|---|
| Backup script | Added; not run |\n| Connection-only preflight | Added with isolated tests; live connection not yet verified |
| Workflow | Manual dispatch only; not run |
| Neon direct connection secret | Configured by owner; connection preflight not yet run |
| External bucket | Provisioned; bucket privacy and settings configured by owner; upload not tested |
| Age key pair | Generated; public recipient configured; live encryption not tested |
| Upload-only credential | Provisioned by owner; upload not tested |
| Bucket versioning/lifecycle | Keep all versions selected; lifecycle expiry not configured |
| First encrypted backup | Not created |
| Restore test | Not performed |
| Independent reviewer | Not designated in this runbook |

No live connection preflight, production dump, migration, database write, restore, or object-storage upload has been performed by this implementation. The owner provisioned the external bucket, credentials, age key pair, and GitHub Environment configuration separately.
