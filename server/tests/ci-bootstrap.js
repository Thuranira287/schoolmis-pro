#!/usr/bin/env node
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { generateSalt, hashPassword } from '../src/utils/password.js';

const here = dirname(fileURLToPath(import.meta.url));
const serverDir = dirname(here);
const migrationsDir = join(serverDir, 'db', 'migrations');

function resolveAdminUrl() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true',
    'CI database bootstrap may only run inside GitHub Actions.');
  const raw = process.env.CI_DATABASE_ADMIN_URL;
  assert.ok(raw, 'CI_DATABASE_ADMIN_URL is required.');
  const url = new URL(raw);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol),
    'Only PostgreSQL URLs are accepted.');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname),
    'Refusing any database host except the local ephemeral CI service.');
  assert.equal(url.port, '5432', 'Unexpected CI PostgreSQL port.');
  assert.equal(decodeURIComponent(url.pathname.slice(1)), 'school_mis_pro_test',
    'Refusing any database except school_mis_pro_test.');
  assert.equal(decodeURIComponent(url.username), 'mispro',
    'Unexpected disposable CI bootstrap role.');
  return raw;
}

function quoteIdentifier(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}
function quoteLiteral(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

async function main() {
  const adminUrl = resolveAdminUrl();
  const client = new pg.Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 10000,
    application_name: 'school-mis-pro-github-ci-bootstrap'
  });
  await client.connect();
  try {
    const identity = await client.query(
      'SELECT current_database() AS database_name, current_user AS role_name, ' +
      'inet_server_port() AS server_port, r.rolsuper AS is_superuser ' +
      'FROM pg_roles r WHERE r.rolname = current_user'
    );
    assert.equal(identity.rows[0]?.database_name, 'school_mis_pro_test');
    assert.equal(identity.rows[0]?.role_name, 'mispro');
    assert.equal(Number(identity.rows[0]?.server_port), 5432);
    assert.equal(identity.rows[0]?.is_superuser, true,
      'The ephemeral CI bootstrap connection must own the disposable test database.');

    const schemaPath = join(serverDir, 'db', 'schema.sql');
    let schema = await readFile(schemaPath, 'utf8');
    const correctedAuditTable = [
      'CREATE TABLE audit_logs (',
      '  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),',
      '  school_id   TEXT REFERENCES schools(admin_key),',
      '  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,',
      '  action      TEXT NOT NULL,',
      '  meta        JSONB,',
      '  timestamp   TIMESTAMPTZ NOT NULL DEFAULT now()',
      ');'
    ].join('\n');
    assert.ok(schema.includes(correctedAuditTable),
      'The canonical audit_logs baseline must define user_id before its index.');
    assert.ok(!schema.includes('CREATE INDEX idx_audit_logs_user ON audit_logs(user_id);') ||
      schema.includes('user_id     UUID REFERENCES users(id) ON DELETE SET NULL,'));

    await client.query('BEGIN');
    try {
      await client.query(schema);
      await client.query(
        'CREATE TABLE public.schema_migrations (' +
        'version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())'
      );
      await client.query(
        "INSERT INTO public.schema_migrations(version) VALUES ('000_initial_schema')"
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }

    const files = (await readdir(migrationsDir))
      .filter(name => /^\d+.*\.sql$/.test(name))
      .sort();
    for (const file of files) {
      if (file === '20261219_reservation_acl_hardening.sql') {
        console.log('Deferring ACL migration until CI application and backup roles are configured: ' + file);
        continue;
      }
      const version = file.replace(/\.sql$/, '');
      const already = await client.query(
        'SELECT 1 FROM public.schema_migrations WHERE version = $1',
        [version]
      );
      if (already.rowCount) continue;
      const sql = await readFile(join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query(
        'INSERT INTO public.schema_migrations(version) VALUES ($1)', [version]
      );
      console.log('Applied CI migration: ' + file);
    }


    // Seed only synthetic, disposable fixtures required by the API and
    // geofence integration suites. These records exist only in this CI DB.
    const schools = [
      ['SCH-API-TEST-A', 'API Test School A'],
      ['SCH-API-TEST-B', 'API Test School B'],
      ['SCH-GEOFENCE-API-TEST', 'Geofence API Test School']
    ];
    for (const school of schools) {
      await client.query(
        "INSERT INTO public.schools (admin_key, name, plan, status, active, trial_started_at, trial_ends_at) " +
        "VALUES ($1, $2, 'trial', 'active', true, now(), now() + interval '14 days')",
        school
      );
    }

    const users = [
      ['super@api.test', 'Sup3rSecret1', 'super_admin', null, 'API Test Super Admin'],
      ['admina@api.test', 'Passw0rd1', 'admin', 'SCH-API-TEST-A', 'API Test School A Admin'],
      ['adminb@api.test', 'Passw0rd1', 'admin', 'SCH-API-TEST-B', 'API Test School B Admin'],
      ['super@geofence-api.test', 'Sup3rSecret1', 'super_admin', null, 'Geofence Test Super Admin'],
      ['teacher@geofence-api.test', 'Passw0rd1', 'teacher', 'SCH-GEOFENCE-API-TEST', 'Geofence Test Teacher']
    ];
    for (const [email, password, role, schoolId, name] of users) {
      const salt = generateSalt();
      const passwordHash = hashPassword(password, salt);
      await client.query(
        'INSERT INTO public.users (email, password_hash, password_salt, role, school_id, name, active) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, true)',
        [email, passwordHash, salt, role, schoolId, name]
      );
    }

    const roleName = 'schoolmis_app';
    const roleExists = await client.query(
      'SELECT 1 FROM pg_roles WHERE rolname = $1', [roleName]
    );
    assert.equal(roleExists.rowCount, 0,
      'Unexpected pre-existing CI runner role; refusing to reuse it.');
    const password = randomBytes(32).toString('base64url');
    const qRole = quoteIdentifier(roleName);
    await client.query(
      'CREATE ROLE ' + qRole + ' LOGIN PASSWORD ' + quoteLiteral(password)
    );
    await client.query('GRANT CONNECT ON DATABASE school_mis_pro_test TO ' + qRole);
    await client.query('GRANT USAGE ON SCHEMA public TO ' + qRole);
    await client.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ' + qRole);
    await client.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ' + qRole);
    await client.query('REVOKE ALL ON TABLE public.schema_migrations FROM ' + qRole);
    await client.query('REVOKE ALL ON TABLE public.admission_number_reservations FROM ' + qRole);
    await client.query('REVOKE ALL ON FUNCTION public.reserve_school_admission_number() FROM PUBLIC, ' + qRole);

    const roleCheck = await client.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1', [roleName]
    );
    assert.equal(roleCheck.rows[0]?.rolsuper, false);
    assert.equal(roleCheck.rows[0]?.rolbypassrls, false);

    // Mirror production: the app role has table + function defaults, while
    // the backup reader has read-only table defaults only. The ACL migration
    // must select the app role without mistaking the backup role for it.
    const backupRoleName = 'schoolmis_backup_reader';
    await client.query('CREATE ROLE ' + quoteIdentifier(backupRoleName) + ' NOLOGIN');
    await client.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ' + qRole
    );
    await client.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ' + qRole
    );
    await client.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ' + quoteIdentifier(backupRoleName)
    );

    const aclSql = await readFile(
      join(migrationsDir, '20261219_reservation_acl_hardening.sql'), 'utf8'
    );
    await client.query(aclSql);
    await client.query(
      'INSERT INTO public.schema_migrations(version) VALUES ($1)',
      ['20261219_reservation_acl_hardening']
    );

    // Re-run the idempotent follow-up grant after the app role exists. The
    // migration loop above ran before CI role setup, so its conditional grant
    // was intentionally a no-op in that first pass.
    const syncConflictGrantSql = await readFile(
      join(migrationsDir, '20261229_sync_conflicts_app_grants.sql'), 'utf8'
    );
    await client.query(syncConflictGrantSql);
    await client.query('REVOKE DELETE ON TABLE public.sync_conflicts FROM ' + qRole);

    // The migration loop ran before the disposable application role existed.
    // Reapply its idempotent grants now that the role is present.
    const restrictedAclSql = await readFile(
      join(migrationsDir, '20270101_application_table_privileges.sql'), 'utf8'
    );
    await client.query(restrictedAclSql);

    const restrictedAclExpectations = [
      ['student_activation_codes', true, true, true, false],
      ['school_deletion_requests', true, true, true, false],
      ['platform_notifications', true, true, true, false],
      ['school_deletion_audit', false, true, false, false],
      ['school_deletion_archives', true, true, true, false],
      ['payment_reversals', true, true, false, false],
      ['payment_reversal_actor_identity', true, true, false, false]
    ];
    for (const [table, select, insert, update, del] of restrictedAclExpectations) {
      const { rows } = await client.query(
        `SELECT
           has_table_privilege($1, to_regclass($2), 'SELECT') AS can_select,
           has_table_privilege($1, to_regclass($2), 'INSERT') AS can_insert,
           has_table_privilege($1, to_regclass($2), 'UPDATE') AS can_update,
           has_table_privilege($1, to_regclass($2), 'DELETE') AS can_delete,
           has_table_privilege($1, to_regclass($2), 'TRUNCATE') AS can_truncate,
           has_table_privilege($1, to_regclass($2), 'REFERENCES') AS can_references,
           has_table_privilege($1, to_regclass($2), 'TRIGGER') AS can_trigger`,
        [roleName, `public.${table}`]
      );
      assert.deepEqual(
        rows[0],
        {
          can_select: select,
          can_insert: insert,
          can_update: update,
          can_delete: del,
          can_truncate: false,
          can_references: false,
          can_trigger: false
        },
        `Unexpected application ACLs for public.${table}`
      );
    }

    const protectedCheck = await client.query(
      `SELECT
         has_table_privilege($1, 'public.admission_number_reservations', 'SELECT')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'INSERT')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'UPDATE')
           OR has_table_privilege($1, 'public.admission_number_reservations', 'DELETE')
           AS can_access_reservation_registry,
         has_function_privilege($1, 'public.reserve_school_admission_number()', 'EXECUTE')
           AS can_execute_reservation_function`,
      [roleName]
    );
    assert.equal(protectedCheck.rows[0]?.can_access_reservation_registry, false);
    assert.equal(protectedCheck.rows[0]?.can_execute_reservation_function, false);

    const conflictAccess = await client.query(
      `SELECT
         has_table_privilege($1, 'public.sync_conflicts', 'SELECT') AS can_select,
         has_table_privilege($1, 'public.sync_conflicts', 'INSERT') AS can_insert,
         has_table_privilege($1, 'public.sync_conflicts', 'UPDATE') AS can_update,
         has_table_privilege($1, 'public.sync_conflicts', 'DELETE') AS can_delete`,
      [roleName]
    );
    assert.equal(conflictAccess.rows[0]?.can_select, true);
    assert.equal(conflictAccess.rows[0]?.can_insert, true);
    assert.equal(conflictAccess.rows[0]?.can_update, true);
    assert.equal(conflictAccess.rows[0]?.can_delete, false);

    const backupDefaults = await client.query(
      `SELECT
         bool_or(d.defaclobjtype = 'r') AS has_table_defaults,
         bool_or(d.defaclobjtype = 'f') AS has_function_defaults
       FROM pg_default_acl d
       CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
       WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
         AND d.defaclnamespace = 'public'::regnamespace
         AND acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = $1)`,
      [backupRoleName]
    );
    assert.equal(backupDefaults.rows[0]?.has_table_defaults, true);
    assert.equal(backupDefaults.rows[0]?.has_function_defaults, false);

    const testUrl = new URL(adminUrl);
    testUrl.username = roleName;
    testUrl.password = password;
    testUrl.pathname = '/school_mis_pro_test';
    testUrl.search = '?sslmode=disable';
    assert.ok(process.env.GITHUB_ENV,
      'GITHUB_ENV is unavailable; refusing to export test credentials.');
    await appendFile(process.env.GITHUB_ENV,
      'TEST_DATABASE_URL=' + testUrl.toString() + '\n',
      { encoding: 'utf8', mode: 0o600 });
    console.log('Disposable CI database is migrated; app-role ACL hardening and backup-reader isolation are verified.');
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('CI database bootstrap failed:', error.message);
  process.exitCode = 1;
});
