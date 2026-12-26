import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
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

const STUDENT_A = 'RLS-TEST-A1';
const STUDENT_B = 'RLS-TEST-B1';
const SNEAKY_STUDENT = 'RLS-TEST-SNEAKY';

const SCHOOL_KEYS = [SCHOOL_A, SCHOOL_B];
const STUDENT_KEYS = [STUDENT_A, STUDENT_B, SNEAKY_STUDENT];

describe('PostgreSQL Row-Level Security — real database-level tenant isolation', () => {
  let fixturesCreated = false;

  before(async () => {
    await resetTestEnvironment();

    await withSuperAdminContext(async (client) => {
      // Never delete or overwrite records belonging to another run.
      const existingSchools = await client.query(
        `SELECT admin_key
         FROM schools
         WHERE admin_key = ANY($1::text[])`,
        [SCHOOL_KEYS]
      );

      const existingStudents = await client.query(
        `SELECT adm_no
         FROM students
         WHERE adm_no = ANY($1::text[])`,
        [STUDENT_KEYS]
      );

      assert.equal(
        existingSchools.rowCount,
        0,
        'RLS test school fixtures already exist; refusing to overwrite them'
      );

      assert.equal(
        existingStudents.rowCount,
        0,
        'RLS test student fixtures already exist; refusing to overwrite them'
      );

      // withSuperAdminContext uses a transaction. Both schools and
      // both learners are committed together.
      await client.query(
        `INSERT INTO schools (admin_key, name)
         VALUES ($1, $2), ($3, $4)`,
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
          // Delete only the exact records created by this test.
          await client.query(
            `DELETE FROM students
             WHERE adm_no = ANY($1::text[])
               AND school_id = ANY($2::text[])`,
            [STUDENT_KEYS, SCHOOL_KEYS]
          );

          // The admission-number reservation registry is a separate,
          // protected table with a school foreign key. Remove only the
          // reservations created for these disposable RLS fixtures.
          await client.query(
            'DELETE FROM admission_number_reservations WHERE school_id = ANY($1::text[])',
            [SCHOOL_KEYS]
          );

          await client.query(
            `DELETE FROM schools
             WHERE admin_key = ANY($1::text[])`,
            [SCHOOL_KEYS]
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

  test('the schools table itself is RLS-protected — School A cannot see School B\\'s row', async () => {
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
