# Production database migration (Neon)

This procedure is intentionally separate from `src/migrate.js`. The existing `pnpm --dir server migrate` command remains restricted to the local `schoolmis_dev` database and must not be repointed at Neon.

## Production safety model

- Run migrations with the dedicated Neon migration-owner role (currently identified as `neondb_owner`).
- Run the API with a separate, least-privileged login role (recommended name: `schoolmis_app`).
- Keep the independent `schoolmis_backup_reader` role read-only. Its table-only SELECT defaults are not the application role and must not receive function privileges.
- The application role must not be a superuser, have `BYPASSRLS`, create databases/roles, replicate, or belong to another role.
- The migration runner verifies the Neon hostname, TLS mode, database name, migration role, application role, explicit confirmation value, and database identity after connecting.
- It requires a direct (non-pooler) Neon connection so its session-level PostgreSQL advisory lock is reliable. It records each applied migration, wraps each migration in a transaction, and refuses ambiguous existing schemas or unknown migration history.
- The runner never uses `DATABASE_URL`. It requires `PRODUCTION_MIGRATION_DATABASE_URL`.
- Do not run this against a database containing application tables without a valid `000_initial_schema` history record.

## 1. Create the application role in Neon

Use the Neon SQL Editor connected as the database owner. Do not use the application role for this setup.

The production database identified during setup is `neondb`, and the migration owner is `neondb_owner`. If either identity has changed, use the actual verified names in the SQL below and in the runner environment.

Choose a strong, unique password and replace the placeholder locally. Never commit the password or put it in this file.

```sql
CREATE ROLE schoolmis_app
  LOGIN
  NOINHERIT
  PASSWORD 'REPLACE_WITH_A_LONG_RANDOM_PASSWORD';

GRANT CONNECT ON DATABASE neondb TO schoolmis_app;
GRANT USAGE ON SCHEMA public TO schoolmis_app;

-- These defaults grant the app access to objects created by neondb_owner.
-- The 20261219 ACL-hardening migration deliberately removes future
-- table/function defaults after the existing application objects are created.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO schoolmis_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO schoolmis_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO schoolmis_app;
```

The production project also has a separate `schoolmis_backup_reader` role. Its public-schema defaults grant SELECT on tables and sequences only; it is intentionally not the application role. The ACL migration identifies the application role by requiring both table and function defaults, so the read-only backup role is excluded.

Do not configure global (all-schema) default privileges for `schoolmis_app` or `schoolmis_backup_reader`.
PostgreSQL combines global and schema-specific default ACLs; a schema-specific
`REVOKE` does not cancel a global grant. Both the migration runner and the
reservation ACL migration reject direct global default table/function grants
to any non-owner role. Keep the intended defaults scoped to `public` as
shown above. Sequence defaults remain scoped to `public` and are intentionally
preserved.

If the role already exists, do not run `CREATE ROLE` again. Verify its flags and grants, then apply only the missing grants. Do not grant it membership in `neondb_owner` or any privileged role.

## 2. Run the production migration command

Run from the repository root using the new branch. Set these variables only in a controlled local terminal session:

| Variable | Expected value |
| --- | --- |
| `PRODUCTION_MIGRATION_DATABASE_URL` | Direct (non-pooled) Neon connection URL for `neondb_owner`, with `sslmode=require` |
| `EXPECTED_PRODUCTION_DATABASE` | `neondb` |
| `EXPECTED_PRODUCTION_ROLE` | `neondb_owner` |
| `EXPECTED_APPLICATION_ROLE` | `schoolmis_app` |
| `CONFIRM_PRODUCTION_MIGRATIONS` | `schoolmis-pro-neon` |

First perform a non-mutating preflight. It connects, verifies the database and roles, checks the migration history, and prints the planned schema/migrations without changing database objects:

```powershell
$env:PRODUCTION_MIGRATION_DRY_RUN = "true"
pnpm --dir server migrate:production
Remove-Item Env:PRODUCTION_MIGRATION_DRY_RUN
```

Review the output. Only after the dry run succeeds and you explicitly intend to apply the schema, run:

```powershell
pnpm --dir server migrate:production
```

Do not set the migration-owner URL as Render's long-term `DATABASE_URL`. Do not store it in source control, a committed file, or ordinary application runtime configuration. Remove the temporary migration environment variables from the terminal session after the run.

The first run against the verified empty database applies `schema.sql`, records `000_initial_schema`, then applies the numbered SQL migrations in filename order. A failed migration is rolled back and is not recorded as applied.

## 3. Configure the API database connection

Only after migrations complete and the resulting schema has been verified:

- Set Render's `DATABASE_URL` to the Neon connection URL for `schoolmis_app` (not `neondb_owner`).
- Keep `PRODUCTION_MIGRATION_DATABASE_URL` out of Render's normal service environment.
- The API role must retain `CONNECT` on the database and `USAGE` on schema `public`.

## 4. Future migrations after ACL hardening

The existing `20261219_reservation_acl_hardening.sql` intentionally revokes the migration owner's default table/function grants to the application role. This protects the admission reservation registry.

The `sync_conflicts` queue and the newer feature tables use explicit least-privilege grants rather than general CRUD:

| Table | Application privileges | Reason |
| --- | --- | --- |
| `sync_conflicts` | SELECT, INSERT, UPDATE | Retain conflict history; no direct deletion |
| `student_activation_codes` | SELECT, INSERT, UPDATE | Validate/consume codes and restore archived rows |
| `school_deletion_requests` | SELECT, INSERT, UPDATE | Manage the request lifecycle; no deletion |
| `platform_notifications` | SELECT, INSERT, UPDATE | Read and mark notifications; no deletion |
| `school_deletion_audit` | INSERT | Append audit events only |
| `school_deletion_archives` | SELECT, INSERT, UPDATE | Create/read archives and mark restoration; no deletion |
| `payment_reversals` | SELECT, INSERT | Append-only financial reversal ledger |
| `payment_reversal_actor_identity` | SELECT, INSERT, DELETE | Read/record encrypted actor mapping; deletion is restricted by the super-admin plus transaction-local erasure guard RLS policy; no update |

The migration `20270101_application_table_privileges.sql` applies these grants explicitly. The runner verifies each exact privilege set, including the absence of forbidden UPDATE/DELETE privileges, separately from the CRUD check for ordinary application tables. Row-level security remains an independent row boundary. Do not restore broad global default table/function grants merely to make future migrations convenient. The runner checks the expected application role on every run, but only requires the default-ACL discovery grants while the existing ACL-hardening migration is still pending. It also verifies USAGE/SELECT on public sequences, confirms that the application role cannot access the admission reservation registry, execute its trigger function, or read/write migration history, and checks forced RLS on core tenant tables. It does not modify RLS policies or settings.

## 5. Important schema correction

The initial schema previously created an index on `audit_logs(user_id)` without defining `user_id`. The baseline schema now defines the nullable user reference, and migration `20261224_audit_logs_user_id.sql` safely adds it to databases that already recorded the original baseline.

## Do not do these things

- Do not run the local-only `pnpm --dir server migrate` command against Neon.
- Do not use the owner URL as the API's permanent `DATABASE_URL`.
- Do not run the migration command until the role setup and expected identity values have been checked.
- Do not bootstrap the first Super Admin until the schema migrations have completed and the API health check confirms the database is up.
