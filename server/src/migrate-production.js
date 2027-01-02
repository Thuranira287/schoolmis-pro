#!/usr/bin/env node

/**
 * Production-only migration runner for School MIS Pro on Neon PostgreSQL.
 *
 * Deliberately separate from migrate.js, which remains local-development-only.
 *
 * Required environment:
 *   PRODUCTION_MIGRATION_DATABASE_URL
 *   EXPECTED_PRODUCTION_DATABASE
 *   EXPECTED_PRODUCTION_ROLE
 *   EXPECTED_APPLICATION_ROLE
 *   CONFIRM_PRODUCTION_MIGRATIONS=schoolmis-pro-neon
 *
 * Never put production credentials in source control.
 */
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const here = dirname(fileURLToPath(import.meta.url));
const dbDir = join(here, '..', 'db');
const MIGRATION_LOCK_ID = 7312042027;
const CONFIRMATION_VALUE = 'schoolmis-pro-neon';
const BASELINE_VERSION = '000_initial_schema';
const ACL_HARDENING_VERSION = '20261219_reservation_acl_hardening';

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function resolveProductionConfig() {
  const connectionString = requiredEnv('PRODUCTION_MIGRATION_DATABASE_URL');
  const expectedDatabase = requiredEnv('EXPECTED_PRODUCTION_DATABASE');
  const expectedRole = requiredEnv('EXPECTED_PRODUCTION_ROLE');
  const expectedApplicationRole = requiredEnv('EXPECTED_APPLICATION_ROLE');

  if (requiredEnv('CONFIRM_PRODUCTION_MIGRATIONS') !== CONFIRMATION_VALUE) {
    throw new Error(
      `Production migration blocked. Set CONFIRM_PRODUCTION_MIGRATIONS=${CONFIRMATION_VALUE} only when intentionally approving a production migration.`
    );
  }

  if (expectedRole === expectedApplicationRole) {
    throw new Error('The migration owner and application role must be different roles.');
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('PRODUCTION_MIGRATION_DATABASE_URL is not a valid PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('Only PostgreSQL connection URLs are accepted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname.endsWith('.neon.tech')) {
    throw new Error('Production migration blocked: the host must be a Neon endpoint.');
  }
  if (hostname.includes('-pooler')) {
    throw new Error(
      'Production migrations require a direct, non-pooled Neon connection so the session advisory lock remains reliable.'
    );
  }

  const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  if (!['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
    throw new Error('Production migration blocked: the URL must specify sslmode=require or stronger.');
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  const username = decodeURIComponent(parsed.username);

  if (database !== expectedDatabase) {
    throw new Error(`Production migration blocked: expected database ${expectedDatabase}.`);
  }
  if (username !== expectedRole) {
    throw new Error(`Production migration blocked: expected migration role ${expectedRole}.`);
  }
  if (!parsed.password) {
    throw new Error('The production migration URL must include its password.');
  }

  return {
    connectionString,
    expectedDatabase,
    expectedRole,
    expectedApplicationRole
  };
}

function normalizeMigrationSql(sql, filename) {
  const beginPattern = /^[ \t]*BEGIN[ \t]*;[ \t]*$/gim;
  const commitPattern = /^[ \t]*COMMIT[ \t]*;[ \t]*$/gim;
  const begins = [...sql.matchAll(beginPattern)].length;
  const commits = [...sql.matchAll(commitPattern)].length;

  if (begins !== commits || begins > 1) {
    throw new Error(
      `Migration ${filename} has unsupported transaction boundaries. Manual review is required.`
    );
  }

  return sql.replace(beginPattern, '').replace(commitPattern, '');
}

async function assertNoGlobalApplicationDefaults(client) {
  const { rows } = await client.query(
    `SELECT DISTINCT d.defaclobjtype, acl.privilege_type,
            CASE WHEN acl.grantee = 0 THEN 'PUBLIC'
                 ELSE pg_get_userbyid(acl.grantee) END AS grantee_name
     FROM pg_default_acl d
     CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
     WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
       AND d.defaclnamespace = 0
       AND d.defaclobjtype IN ('r', 'f')
       AND acl.grantee <> 0
       AND acl.grantee <> d.defaclrole`
  );

  if (rows.length) {
    const grants = rows.map(row =>
      `${row.grantee_name}:${row.defaclobjtype === 'r' ? 'tables' : 'functions'}:${row.privilege_type}`
    );
    throw new Error(
      `Unexpected global default table/function privileges exist for non-owner roles: ${grants.join(', ')}. Remove global grants and use documented schema-scoped defaults only.`
    );
  }
}

async function assertApplicationRole(client, config, aclMigrationPending) {
  const { rows } = await client.query(
    `SELECT
       r.rolname,
       r.rolcanlogin,
       r.rolsuper,
       r.rolcreatedb,
       r.rolcreaterole,
       r.rolreplication,
       r.rolbypassrls,
       has_database_privilege(r.rolname, current_database(), 'CONNECT') AS can_connect,
       has_schema_privilege(r.rolname, 'public', 'USAGE') AS can_use_public,
       EXISTS (
         SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid
       ) AS has_role_memberships
     FROM pg_roles r
     WHERE r.rolname = $1`,
    [config.expectedApplicationRole]
  );

  const role = rows[0];
  if (!role) {
    throw new Error(`Required application role ${config.expectedApplicationRole} does not exist.`);
  }

  if (
    !role.rolcanlogin ||
    role.rolsuper ||
    role.rolcreatedb ||
    role.rolcreaterole ||
    role.rolreplication ||
    role.rolbypassrls ||
    role.has_role_memberships
  ) {
    throw new Error(
      'Application role is over-privileged. It must not be superuser, BYPASSRLS, CREATEDB, CREATEROLE, REPLICATION, or a member of another role.'
    );
  }

  if (!role.can_connect || !role.can_use_public) {
    throw new Error(
      'Application role must have CONNECT on this database and USAGE on schema public.'
    );
  }

  if (!aclMigrationPending) return;

  const defaults = await client.query(
    `SELECT array_agg(role_name ORDER BY role_name) AS app_roles
     FROM (
       SELECT recipient.rolname AS role_name
       FROM pg_default_acl d
       CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
       JOIN pg_roles recipient ON recipient.oid = acl.grantee
       WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
         AND d.defaclnamespace = 'public'::regnamespace
         AND d.defaclobjtype IN ('r', 'f')
         AND acl.grantee <> 0
         AND acl.grantee <> d.defaclrole
       GROUP BY recipient.rolname
       HAVING bool_or(d.defaclobjtype = 'r')
          AND bool_or(d.defaclobjtype = 'f')
     ) AS configured_application_roles`
  );

  const appRoles = defaults.rows[0]?.app_roles || [];
  if (
    appRoles.length !== 1 ||
    appRoles[0] !== config.expectedApplicationRole
  ) {
    throw new Error(
      'Before the ACL-hardening migration, configure default privileges for exactly the expected application role on public tables and functions using the approved internal migration procedure.'
    );
  }
}

async function applyMigration(client, file, version) {
  const sql = await readFile(join(dbDir, 'migrations', file), 'utf8');
  const normalizedSql = normalizeMigrationSql(sql, file);

  await client.query('BEGIN');
  try {
    if (normalizedSql.trim()) {
      await client.query(normalizedSql);
    }
    await client.query(
      'INSERT INTO public.schema_migrations(version) VALUES ($1)',
      [version]
    );
    await client.query('COMMIT');
    console.log(`Applied ${file}`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function migrateProduction() {
  const config = resolveProductionConfig();
  const dryRun = process.env.PRODUCTION_MIGRATION_DRY_RUN === 'true';
  const client = new pg.Client({
    connectionString: config.connectionString,
    connectionTimeoutMillis: 15000,
    application_name: 'schoolmis-production-migration'
  });

  let connected = false;
  let lockAcquired = false;

  try {
    await client.connect();
    connected = true;

    const { rows: identityRows } = await client.query(`
      SELECT
        current_database() AS database_name,
        current_user AS role_name,
        inet_server_port() AS server_port
    `);
    const identity = identityRows[0];

    if (
      identity.database_name !== config.expectedDatabase ||
      identity.role_name !== config.expectedRole
    ) {
      throw new Error(
        'Production migration blocked: connected database identity does not match the explicitly expected database and migration role.'
      );
    }

    console.log(`Connected to verified Neon database: ${identity.database_name}`);
    console.log(`Migration owner: ${identity.role_name}`);
    console.log(`PostgreSQL endpoint port: ${identity.server_port}`);

    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_ID]);
    lockAcquired = true;

    const { rows: historyTableRows } = await client.query(
      "SELECT to_regclass('public.schema_migrations') AS history_table"
    );
    const historyExists = Boolean(historyTableRows[0].history_table);

    let appliedVersions = [];
    if (historyExists) {
      const { rows } = await client.query(
        'SELECT version FROM public.schema_migrations ORDER BY version'
      );
      appliedVersions = rows.map(row => row.version);

      const { rows: ownerRows } = await client.query(
        `SELECT c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) AS owned_by_migration_role
         FROM pg_class c
         WHERE c.oid = 'public.schema_migrations'::regclass`
      );
      if (!ownerRows[0]?.owned_by_migration_role) {
        throw new Error('Migration history table is not owned by the current migration role.');
      }
    }

    const migrationsDir = join(dbDir, 'migrations');
    const files = (await readdir(migrationsDir))
      .filter(name => /^\d+.*\.sql$/i.test(name))
      .sort();
    const migrationVersions = files.map(file => file.replace(/\.sql$/i, ''));
    const knownVersions = new Set([BASELINE_VERSION, ...migrationVersions]);
    const unknownVersions = appliedVersions.filter(version => !knownVersions.has(version));

    if (unknownVersions.length) {
      throw new Error(
        `Database contains migration versions not present in this source branch: ${unknownVersions.join(', ')}. Refusing to continue.`
      );
    }

    const hasBaseline = appliedVersions.includes(BASELINE_VERSION);
    if (!hasBaseline && appliedVersions.length > 0) {
      throw new Error(
        'Migration history contains applied migrations but no 000_initial_schema baseline. Refusing to infer or repair this state automatically.'
      );
    }

    const aclMigrationPending = migrationVersions.includes(ACL_HARDENING_VERSION) &&
      !appliedVersions.includes(ACL_HARDENING_VERSION);

    await assertApplicationRole(client, config, aclMigrationPending);
    await assertNoGlobalApplicationDefaults(client);

    const { rows: schoolsRows } = await client.query(
      "SELECT to_regclass('public.schools') AS schools"
    );

    if (dryRun) {
      const { rows: existingTables } = await client.query(`
        SELECT tablename
        FROM pg_catalog.pg_tables
        WHERE schemaname = 'public'
          AND tablename <> 'schema_migrations'
        LIMIT 1
      `);

      if (!hasBaseline && (schoolsRows[0].schools || existingTables.length)) {
        throw new Error(
          'Dry run blocked: application tables exist without the 000_initial_schema baseline.'
        );
      }
      if (hasBaseline && !schoolsRows[0].schools) {
        throw new Error(
          'Dry run blocked: the migration baseline exists but public.schools is missing.'
        );
      }

      if (!hasBaseline) console.log('DRY RUN: would apply server/db/schema.sql');
      const pending = files.filter(file =>
        !appliedVersions.includes(file.replace(/\.sql$/i, ''))
      );
      if (pending.length) {
        for (const file of pending) console.log(`DRY RUN: would apply ${file}`);
      } else {
        console.log('DRY RUN: no pending numbered migrations.');
      }
      console.log('DRY RUN complete. No schema or migration-history changes were made.');
      return;
    }

    if (!historyExists) {
      await client.query(`
        CREATE TABLE public.schema_migrations (
          version TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `);
    }

    // The application role must never read or alter migration history.
    await client.query(
      'REVOKE ALL PRIVILEGES ON TABLE public.schema_migrations FROM PUBLIC'
    );
    await client.query(
      'REVOKE ALL PRIVILEGES ON TABLE public.schema_migrations FROM ' +
      '"' + config.expectedApplicationRole.replace(/"/g, '""') + '"'
    );

    if (!hasBaseline) {
      const { rows: existingTables } = await client.query(`
        SELECT tablename
        FROM pg_catalog.pg_tables
        WHERE schemaname = 'public'
          AND tablename <> 'schema_migrations'
        LIMIT 1
      `);

      if (schoolsRows[0].schools || existingTables.length) {
        throw new Error(
          'Existing application tables detected without the 000_initial_schema baseline. Automatic baselining is disabled; inspect and reconcile the database first.'
        );
      }

      console.log('Applying initial production schema...');
      const schema = await readFile(join(dbDir, 'schema.sql'), 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(schema);
        await client.query(
          'INSERT INTO public.schema_migrations(version) VALUES ($1)',
          [BASELINE_VERSION]
        );
        await client.query('COMMIT');
        console.log('Applied initial schema.');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    } else if (!schoolsRows[0].schools) {
      throw new Error(
        'The migration baseline exists but public.schools is missing. Refusing to continue with an inconsistent database.'
      );
    }

    for (const file of files) {
      const version = file.replace(/\.sql$/i, '');
      if (appliedVersions.includes(version)) {
        console.log(`Skipping already applied migration: ${file}`);
        continue;
      }
      await applyMigration(client, file, version);
    }

    const tableAccess = await client.query(
      `SELECT
         c.relname AS table_name,
         has_table_privilege($1, c.oid, 'SELECT') AS can_select,
         has_table_privilege($1, c.oid, 'INSERT') AS can_insert,
         has_table_privilege($1, c.oid, 'UPDATE') AS can_update,
         has_table_privilege($1, c.oid, 'DELETE') AS can_delete
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p')
         AND c.relname NOT IN (
           'schema_migrations',
           'admission_number_reservations',
           'sync_conflicts',
           'student_activation_codes',
           'school_deletion_requests',
           'platform_notifications',
           'school_deletion_audit',
           'school_deletion_archives',
           'payment_reversals',
           'payment_reversal_actor_identity'
         )`,
      [config.expectedApplicationRole]
    );

    const missingAccess = tableAccess.rows.filter(row =>
      !row.can_select || !row.can_insert || !row.can_update || !row.can_delete
    );
    if (missingAccess.length) {
      throw new Error(
        `Application role is missing required CRUD privileges on: ${missingAccess.map(row => row.table_name).join(', ')}.`
      );
    }

    // Newer feature tables have deliberately narrower ACLs than ordinary
    // tenant CRUD tables. RLS still scopes rows; SQL grants additionally limit
    // which operations the API role can perform on each object.
    const restrictedTablePrivileges = [
      { table: 'sync_conflicts', select: true, insert: true, update: true, delete: false },
      { table: 'student_activation_codes', select: true, insert: true, update: true, delete: false },
      { table: 'school_deletion_requests', select: true, insert: true, update: true, delete: false },
      { table: 'platform_notifications', select: true, insert: true, update: true, delete: false },
      { table: 'school_deletion_audit', select: false, insert: true, update: false, delete: false },
      { table: 'school_deletion_archives', select: true, insert: true, update: true, delete: false },
      { table: 'payment_reversals', select: true, insert: true, update: false, delete: false },
      { table: 'payment_reversal_actor_identity', select: true, insert: true, update: false, delete: true }
    ];

    for (const expected of restrictedTablePrivileges) {
      const { rows } = await client.query(
        `SELECT
           to_regclass($2) IS NOT NULL AS table_exists,
           COALESCE(has_table_privilege($1, to_regclass($2), 'SELECT'), false) AS can_select,
           COALESCE(has_table_privilege($1, to_regclass($2), 'INSERT'), false) AS can_insert,
           COALESCE(has_table_privilege($1, to_regclass($2), 'UPDATE'), false) AS can_update,
           COALESCE(has_table_privilege($1, to_regclass($2), 'DELETE'), false) AS can_delete,
           COALESCE(has_table_privilege($1, to_regclass($2), 'TRUNCATE'), false) AS can_truncate,
           COALESCE(has_table_privilege($1, to_regclass($2), 'REFERENCES'), false) AS can_references,
           COALESCE(has_table_privilege($1, to_regclass($2), 'TRIGGER'), false) AS can_trigger`,
        [config.expectedApplicationRole, `public.${expected.table}`]
      );
      const actual = rows[0];
      if (!actual.table_exists) {
        throw new Error(`Required application table public.${expected.table} is missing.`);
      }
      const mismatches = ['select', 'insert', 'update', 'delete']
        .filter(privilege => actual[`can_${privilege}`] !== expected[privilege]);
      const elevatedPrivileges = ['truncate', 'references', 'trigger']
        .filter(privilege => actual[`can_${privilege}`]);
      if (mismatches.length || elevatedPrivileges.length) {
        const details = [...mismatches, ...elevatedPrivileges];
        throw new Error(
          `Application role has unexpected privileges on public.${expected.table}: ${details.join(', ')}.`
        );
      }
    }

    const sequenceAccess = await client.query(
      `SELECT
         c.relname AS sequence_name,
         has_sequence_privilege($1, c.oid, 'USAGE') AS can_use,
         has_sequence_privilege($1, c.oid, 'SELECT') AS can_select
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind = 'S'`,
      [config.expectedApplicationRole]
    );
    const missingSequenceAccess = sequenceAccess.rows.filter(row =>
      !row.can_use || !row.can_select
    );
    if (missingSequenceAccess.length) {
      throw new Error(
        `Application role is missing USAGE/SELECT privileges on sequences: ${missingSequenceAccess.map(row => row.sequence_name).join(', ')}.`
      );
    }

    const protectedAccess = await client.query(
      `SELECT
         has_table_privilege($1, 'public.admission_number_reservations', 'SELECT')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'INSERT')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'UPDATE')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'DELETE')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'TRUNCATE')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'REFERENCES')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'TRIGGER')
           AS can_access_reservation_registry,
         has_function_privilege($1, 'public.reserve_school_admission_number()', 'EXECUTE')
           AS can_execute_reservation_function,
         has_table_privilege($1, 'public.schema_migrations', 'SELECT')
           OR has_table_privilege($1, 'public.schema_migrations', 'INSERT')
           OR has_table_privilege($1, 'public.schema_migrations', 'UPDATE')
           OR has_table_privilege($1, 'public.schema_migrations', 'DELETE')
           AS can_access_migration_history`,
      [config.expectedApplicationRole]
    );
    const protectedPrivileges = protectedAccess.rows[0];
    if (
      protectedPrivileges.can_access_reservation_registry ||
      protectedPrivileges.can_execute_reservation_function ||
      protectedPrivileges.can_access_migration_history
    ) {
      throw new Error(
        'Application role has unexpected access to the admission reservation registry, its trigger function, or migration history.'
      );
    }

    const rls = await client.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE oid = ANY($1::regclass[])`,
      [['public.schools', 'public.users', 'public.students', 'public.audit_logs']]
    );
    const insecureTables = rls.rows.filter(row =>
      !row.relrowsecurity || !row.relforcerowsecurity
    );
    if (insecureTables.length) {
      throw new Error(
        `Row-level security is not both enabled and forced on: ${insecureTables.map(row => row.relname).join(', ')}.`
      );
    }

    console.log('Verified application table/sequence privileges, protected-object access, and forced RLS on core tenant tables.');
    console.log('Production database migrations completed successfully.');
  } finally {
    if (connected) {
      if (lockAcquired) {
        await client.query(
          'SELECT pg_advisory_unlock($1::bigint)',
          [MIGRATION_LOCK_ID]
        ).catch(() => {});
      }
      await client.end();
    }
  }
}

migrateProduction().catch(error => {
  console.error('Production migration failed:', error.message);
  process.exitCode = 1;
});
