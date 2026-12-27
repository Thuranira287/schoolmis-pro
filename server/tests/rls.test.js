import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import { resetTestEnvironment } from './setup.js';
import {
  withTenantContext,
  withSuperAdminContext,
  closePool
} from '../src/db.js';

dotenv.config();

const SCHOOL_A = 'SCH-RLS-TEST-A';
const SCHOOL_B = 'SCH-RLS-TEST-B';

// Admission-number reservations are intentionally permanent. Use a fresh
// admission number for each test process so a prior run cannot collide.
const RUN_ID = randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
const STUDENT_A = `RLS-${RUN_ID}-A1`;
const STUDENT_B = `RLS-${RUN_ID}-B1`;
const SNEAKY_STUDENT = `RLS-${RUN_ID}-SNEAKY`;

const SCHOOL_KEYS = [SCHOOL_A, SCHOOL_B];
const STUDENT_KEYS = [STUDENT_A, STUDENT_B, SNEAKY_STUDENT];

describe('PostgreSQL Row-Level Security — real database-level tenant isolation', () => {
  let fixturesCreated = false;

  before(async () => {
    await resetTestEnvironment();

    await withSuperAdminContext(async (client) => {
      // These two synthetic schools are stable test fixtures. They must not
      // be deleted: admission_number_reservations references schools with
      // ON DELETE RESTRICT and reservations are intentionally permanent.
      const existingSchools = await client.query(
        `SELECT admin_key, name
         FROM schools
         WHERE admin_key = ANY($1::text[])`,
        [SCHOOL_KEYS]
      );

      const expectedNames = new Map([
        [SCHOOL_A, 'RLS Test School A'],
        [SCHOOL_B, 'RLS Test School B']
      ]);

      for (const school of existingSchools.rows) {
        assert.equal(
          school.name,
          expectedNames.get(school.admin_key),
          `Existing RLS fixture ${school.admin_key} does not match the expected test school`
        );
      }

      const existingStudents = await client.query(
        `SELECT adm_no
         FROM students
         WHERE adm_no = ANY($1::text[])`,
        [STUDENT_KEYS]
      );

      assert.equal(
        existingStudents.rowCount,
        0,
        'Generated RLS test student fixtures unexpectedly already exist'
      );

      // Create only missing fixture schools. ON CONFLICT makes concurrent
      // setup attempts harmless; existing school identities were checked above.
      await client.query(
        `INSERT INTO schools (admin_key, name)
         VALUES ($1, $2), ($3, $4)
         ON CONFLICT (admin_key) DO NOTHING`,
        [
          SCHOOL_A, 'RLS Test School A',
          SCHOOL_B, 'RLS Test School B'
        ]
      );

      await client.query(
        `INSERT INTO students
          (school_id, adm_no, first_name, last_name, grade, level, class)
         VALUES
          ($1, $2, 'Alice', 'Anderson', 8, 'junior', '8 East'),
          ($3, $4, 'Bob', 'Brown', 8, 'junior', '8 East')`,
        [SCHOOL_A, STUDENT_A, SCHOOL_B, STUDENT_B]
      );
    });

    // Set only after successful transaction completion.
    fixturesCreated = true;
  });

  after(async () => {
    try {
      if (fixturesCreated) {
        await withSuperAdminContext(async (client) => {
          // Remove only this run's learners. Their reservation rows remain
          // by design, preserving the application's no-reuse guarantee.
          await client.query(
            `DELETE FROM students
             WHERE adm_no = ANY($1::text[])
               AND school_id = ANY($2::text[])`,
            [STUDENT_KEYS, SCHOOL_KEYS]
          );
        });
      }
    } finally {
      await closePool();
    }
  });

  test('School A context sees ONLY its own student', async () => {
    const rows = await withTenantContext(
      { schoolId: SCHOOL_A, isSuperAdmin: false },
      (client) =>
        client.query(
          `SELECT adm_no
           FROM students
           WHERE adm_no = ANY($1::text[])`,
          [[STUDENT_A, STUDENT_B]]
        ).then((result) => result.rows)
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].adm_no, STUDENT_A);
  });

  test('School A querying School B directly by school_id returns ZERO rows', async () => {
    const rows = await withTenantContext(
      { schoolId: SCHOOL_A, isSuperAdmin: false },
      (client) =>
        client.query(
          'SELECT adm_no FROM students WHERE school_id = $1',
          [SCHOOL_B]
        ).then((result) => result.rows)
    );

    assert.equal(rows.length, 0);
  });

  test('School A attempting to INSERT a row claiming to be School B is rejected by the database', async () => {
    await assert.rejects(
      () =>
        withTenantContext(
          { schoolId: SCHOOL_A, isSuperAdmin: false },
          (client) =>
            client.query(
              `INSERT INTO students
                (school_id, adm_no, first_name, last_name, grade, level, class)
               VALUES ($1, $2, 'Sneaky', 'Attacker', 8, 'junior', '8 East')`,
              [SCHOOL_B, SNEAKY_STUDENT]
            )
        ),
      /row-level security/i
    );
  });

  test('super_admin context sees BOTH schools', async () => {
    const rows = await withTenantContext(
      { schoolId: null, isSuperAdmin: true },
      (client) =>
        client.query(
          `SELECT adm_no
           FROM students
           WHERE adm_no = ANY($1::text[])
           ORDER BY adm_no`,
          [[STUDENT_A, STUDENT_B]]
        ).then((result) => result.rows)
    );

    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((row) => row.adm_no),
      [STUDENT_A, STUDENT_B]
    );
  });

  test('the schools table itself is RLS-protected — School A cannot see School B\'s row', async () => {
    const rows = await withTenantContext(
      { schoolId: SCHOOL_A, isSuperAdmin: false },
      (client) =>
        client.query(
          `SELECT admin_key
           FROM schools
           WHERE admin_key = ANY($1::text[])`,
          [SCHOOL_KEYS]
        ).then((result) => result.rows)
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].admin_key, SCHOOL_A);
  });
});
