# Off-site PostgreSQL backup connection preflight

The manual **Off-site backup connection preflight** workflow verifies the dedicated Neon backup connection only.

## Required GitHub Environment

Configure the `offsite-backup` environment with:

- Secret: `BACKUP_DATABASE_URL` — direct (non-pooler) Neon URI for `schoolmis_backup_reader`, with TLS required.
- Variable: `BACKUP_EXPECTED_HOST` — exact direct Neon hostname.
- Variable: `BACKUP_EXPECTED_DATABASE` — expected database name.

Do not put credentials or private keys in repository variables, source files, workflow logs, or chat.

## What the preflight checks

- Exact direct endpoint, database, TLS mode, and dedicated role identity.
- Role is not a superuser and has `BYPASSRLS` for complete backup reads.
- Database CONNECT is allowed and database CREATE is not.
- Non-system schemas are usable but not creatable by the backup role.
- Existing non-system tables/views and sequences are readable, with no table or sequence write privileges.

The script issues read-only catalog/privilege queries. It does not run `pg_dump`, encrypt data, contact Backblaze B2, create objects, or change database permissions.

A successful preflight is not a backup, upload, restore, or disaster-recovery test. Those remain separate gates and require their own review.
