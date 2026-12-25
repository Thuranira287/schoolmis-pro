import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const here = dirname(fileURLToPath(import.meta.url));
const schemaSql = await readFile(join(here, '../db/schema.sql'), 'utf8');
const reservationSql = await readFile(
  join(here, '../db/migrations/20261216_admission_number_reservations.sql'),
  'utf8'
);
const aclSql = await readFile(
  join(here, '../db/migrations/20261219_reservation_acl_hardening.sql'),
  'utf8'
);

const ownerRole = 'schoolmis_dev_owner';
const appRole = 'schoolmis_dev_app';

function databaseUrl(database) {
  const url = new URL(process.env.MIGRATION_DATABASE_URL);
  url.pathname = '/' + database;
  return url.toString();
}

async function withDisposableDatabase(run) {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'MIGRATION_DATABASE_URL is required');
  const database = 'schoolmis_reservation_test_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await admin.connect();

  try {
    await admin.query('CREATE DATABASE "' + database + '"');
    const client = new Client({ connectionString: databaseUrl(database) });
    await client.connect();

    try {
      const identity = await client.query('SELECT current_user AS role_name');
      assert.equal(identity.rows[0].role_name, ownerRole);

      await client.query('GRANT CONNECT ON DATABASE "' + database + '" TO ' + appRole);
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE schoolmis_dev_owner IN SCHEMA public
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO schoolmis_dev_app`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE schoolmis_dev_owner IN SCHEMA public
         GRANT USAGE, SELECT ON SEQUENCES TO schoolmis_dev_app`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE schoolmis_dev_owner IN SCHEMA public
         GRANT EXECUTE ON FUNCTIONS TO schoolmis_dev_app`
      );
      await client.query(schemaSql);
      await run(client);
    } finally {
      await client.end();
    }
  } finally {
    await admin.query('DROP DATABASE IF EXISTS "' + database + '" WITH (FORCE)');
    await admin.end();
  }
}

async function seedSchools(client) {
  await client.query("SELECT set_config('app.is_super_admin', 'true', false)");
  await client.query(
    "INSERT INTO schools (admin_key, name) VALUES ('school-a', 'School A'), ('school-b', 'School B')"
  );
}

async function insertStudent(client, { id = randomUUID(), school = 'school-a', admNo }) {
  await client.query(
    `INSERT INTO students
       (id, school_id, adm_no, first_name, last_name, grade, level)
     VALUES ($1, $2, $3, 'Test', 'Learner', 5, 'junior')`,
    [id, school, admNo]
  );
  return id;
}

async function insertArchived(client, { id = randomUUID(), school = 'school-a', admNo }) {
  await client.query(
    `INSERT INTO archived_students (id, school_id, adm_no, first_name, last_name)
     VALUES ($1, $2, $3, 'Test', 'Learner')`,
    [id, school, admNo]
  );
  return id;
}

test('admission reservation migration backfills history, enforces triggers, and preserves tenant isolation', async () => {
  await withDisposableDatabase(async client => {
    await seedSchools(client);

    // A learner may temporarily exist in both tables during archive sync.
    const sameLearnerId = randomUUID();
    await insertStudent(client, {
      id: sameLearnerId,
      school: 'school-a',
      admNo: 'STU 001'
    });
    await insertArchived(client, {
      id: sameLearnerId,
      school: 'school-a',
      admNo: ' stu001 '
    });

    // The same normalized admission number is valid in another tenant.
    await insertStudent(client, {
      school: 'school-b',
      admNo: 'STU001'
    });
    await insertStudent(client, {
      school: 'school-a',
      admNo: 'CROSS 999'
    });

    await client.query(reservationSql);
    await client.query(aclSql);

    const backfill = await client.query(
      `SELECT school_id, normalized_adm_no, student_id
         FROM admission_number_reservations
        ORDER BY school_id, normalized_adm_no`
    );
    assert.equal(backfill.rowCount, 3);
    assert.deepEqual(
      backfill.rows.map(row => [row.school_id, row.normalized_adm_no]),
      [['school-a', 'CROSS999'], ['school-a', 'STU001'], ['school-b', 'STU001']]
    );
    assert.equal(backfill.rows[1].student_id, sameLearnerId);

    const rlsState = await client.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
        WHERE oid = ANY(ARRAY[
          'public.schools'::regclass,
          'public.students'::regclass,
          'public.archived_students'::regclass,
          'public.admission_number_reservations'::regclass
        ])`
    );
    assert.equal(rlsState.rowCount, 4);
    assert.ok(rlsState.rows.every(row => row.relrowsecurity && row.relforcerowsecurity));

    await client.query('SET ROLE schoolmis_dev_app');
    await client.query("SELECT set_config('app.is_super_admin', 'false', false)");
    await client.query("SELECT set_config('app.current_school_id', 'school-a', false)");

    const visibleSchools = await client.query('SELECT admin_key FROM schools ORDER BY admin_key');
    assert.deepEqual(visibleSchools.rows.map(row => row.admin_key), ['school-a']);

    const visibleStudents = await client.query('SELECT school_id FROM students');
    assert.ok(visibleStudents.rows.every(row => row.school_id === 'school-a'));

    // Active -> archived duplicate is rejected by the reservation trigger.
    await assert.rejects(
      insertArchived(client, { school: 'school-a', admNo: 'stu 001' }),
      error => error.code === '23505'
    );

    // Archived -> active duplicate is also rejected.
    await insertArchived(client, { school: 'school-a', admNo: 'ARCH 002' });
    await assert.rejects(
      insertStudent(client, { school: 'school-a', admNo: 'arch002' }),
      error => error.code === '23505'
    );

    // The same admission number can be reserved by another school through its own tenant context.
    await client.query("SELECT set_config('app.current_school_id', 'school-b', false)");
    await insertStudent(client, { school: 'school-b', admNo: 'cross999' });
    const schoolBStudents = await client.query('SELECT school_id FROM students');
    assert.ok(schoolBStudents.rows.length > 0);
    assert.ok(schoolBStudents.rows.every(row => row.school_id === 'school-b'));

    await assert.rejects(
      client.query('SELECT * FROM admission_number_reservations'),
      error => error.code === '42501'
    );
    const functionAccess = await client.query(
      "SELECT has_function_privilege(current_user, 'public.reserve_school_admission_number()', 'EXECUTE') AS allowed"
    );
    assert.equal(functionAccess.rows[0].allowed, false);
  });

  // Conflicting historical identities must abort the migration atomically.
  await withDisposableDatabase(async client => {
    await seedSchools(client);
    await insertStudent(client, { school: 'school-a', admNo: 'DUP 100' });
    await insertArchived(client, { school: 'school-a', admNo: 'dup100' });

    await assert.rejects(
      client.query(reservationSql),
      /duplicate admission number DUP100 across active\/archived learners/
    );

    await client.query('ROLLBACK');

    const registry = await client.query(
      "SELECT to_regclass('public.admission_number_reservations') AS registry"
    );
    assert.equal(registry.rows[0].registry, null);
  });
});
