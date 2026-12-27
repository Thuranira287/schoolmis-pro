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
    const auditTable = [
      'CREATE TABLE audit_logs (',
      '  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),',
      '  school_id   TEXT REFERENCES schools(admin_key),',
      '  action      TEXT NOT NULL,',
      '  meta        JSONB,',
      '  timestamp   TIMESTAMPTZ NOT NULL DEFAULT now()',
      ');'
    ].join('\n');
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
    assert.ok(schema.includes(auditTable),
      'Expected audit_logs baseline block was not found; refusing an unreviewed schema transformation.');
    schema = schema.replace(auditTable, correctedAuditTable);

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
        console.log('Skipping unsafe historical ACL migration in CI: ' + file);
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

    const roleName = 'schoolmis_ci_runner';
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
    console.log('Disposable CI database is migrated; restricted non-superuser RLS test role is ready.');
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('CI database bootstrap failed:', error.message);
  process.exitCode = 1;
});
