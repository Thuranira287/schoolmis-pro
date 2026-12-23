
import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import {
  seedTestSchool,
  activateTestSchool
} from './helpers/schools.js';

import {
  createStudent,
  getStudent,
  listStudents
} from '../www/modules/students.js';

import {
  recordPayment,
  getPaymentsForStudent
} from '../www/modules/payments.js';

import {
  updateSchoolConfig,
  getSchoolConfig
} from '../www/modules/settings.js';

import { listUsersForSchool } from '../www/modules/users.js';
import { resetTestEnvironment } from './setup.js';

describe(
  'Multi-tenant isolation — the explicit "no school sees another school\'s data" requirement',
  () => {
    let superAdmin;
    let adminA;
    let adminB;
    let accountantA;
    let studentA;
    let studentB;

    before(async () => {
      await resetTestEnvironment();

      superAdmin = await bootstrapFirstSuperAdmin({
        email: 'super@tenant.test',
        password: 'Sup3rSecret1',
        name: 'Super'
      });

      await seedTestSchool({
        name: 'School A',
        adminKey: 'SCH-A-TENANT-TEST'
      });

      await seedTestSchool({
        name: 'School B',
        adminKey: 'SCH-B-TENANT-TEST'
      });

      adminA = await registerUser(superAdmin, {
        email: 'admina@tenant.test',
        password: 'Passw0rd1',
        role: 'admin',
        schoolId: 'SCH-A-TENANT-TEST',
        name: 'Admin A'
      });

      adminB = await registerUser(superAdmin, {
        email: 'adminb@tenant.test',
        password: 'Passw0rd1',
        role: 'admin',
        schoolId: 'SCH-B-TENANT-TEST',
        name: 'Admin B'
      });

      accountantA = await registerUser(superAdmin, {
        email: 'accountant@tenant.test',
        password: 'Passw0rd1',
        role: 'accountant',
        schoolId: 'SCH-A-TENANT-TEST',
        name: 'Accountant A'
      });

      // Activate School A's signed test licence before creating its student.
      await activateTestSchool('SCH-A-TENANT-TEST');

      studentA = await createStudent(adminA, {
        admNo: 'TEN-A-001',
        firstName: 'Alice',
        lastName: 'Anderson',
        grade: 8,
        class: '8 East'
      });

      // Switch to School B's licence before creating its student.
      await activateTestSchool('SCH-B-TENANT-TEST');

      studentB = await createStudent(adminB, {
        admNo: 'TEN-B-001',
        firstName: 'Bob',
        lastName: 'Brown',
        grade: 8,
        class: '8 East'
      });

      // Restore School A as the default active test licence.
      await activateTestSchool('SCH-A-TENANT-TEST');
    });

    test('bootstrap only works once — refuses when accounts already exist', async () => {
      await assert.rejects(
        () =>
          bootstrapFirstSuperAdmin({
            email: 'second@tenant.test',
            password: 'Whatever1',
            name: 'Nope'
          }),
        /already has accounts/
      );
    });

    test('School A admin can read their own student', async () => {
      const fetched = await getStudent(adminA, studentA.id);
      assert.equal(fetched.admNo, 'TEN-A-001');
    });

    test('School A admin CANNOT read School B\'s student by id', async () => {
      await assert.rejects(
        () => getStudent(adminA, studentB.id),
        /different school/
      );
    });

    test('School B admin CANNOT read School A\'s student by id', async () => {
      await assert.rejects(
        () => getStudent(adminB, studentA.id),
        /different school/
      );
    });

    test('the same admission number is allowed in different schools', async () => {
      await activateTestSchool('SCH-B-TENANT-TEST');

      const sameNumberB = await createStudent(adminB, {
        admNo: 'COMMON-001',
        firstName: 'Beatrice',
        lastName: 'Brown',
        grade: 8,
        class: '8 West'
      });

      await activateTestSchool('SCH-A-TENANT-TEST');

      const sameNumberA = await createStudent(adminA, {
        admNo: 'COMMON-001',
        firstName: 'Andrew',
        lastName: 'Amani',
        grade: 8,
        class: '8 East'
      });

      assert.equal(sameNumberB.admNo, sameNumberA.admNo);
      assert.equal(sameNumberB.schoolId, adminB.schoolId);
      assert.equal(sameNumberA.schoolId, adminA.schoolId);
    });

    test('duplicate admission numbers are rejected within the same school', async () => {
      await activateTestSchool('SCH-A-TENANT-TEST');

      await createStudent(adminA, {
        admNo: 'LOCAL-DUP-01',
        firstName: 'One',
        lastName: 'Learner',
        grade: 8,
        class: '8 East'
      });

      await assert.rejects(
        () =>
          createStudent(adminA, {
            admNo: 'LOCAL-DUP-01',
            firstName: 'Two',
            lastName: 'Learner',
            grade: 8,
            class: '8 East'
          }),
        /already used in your school/
      );
    });

    test('listStudents for School A never includes School B\'s students, even with a matching search', async () => {
      const { results } = await listStudents(adminA, {
        search: 'Bob'
      });

      assert.equal(
        results.length,
        0,
        'School A\'s student list must not surface School B\'s "Bob"'
      );
    });

    test('super_admin CAN read both schools\' students', async () => {
      const fromA = await getStudent(superAdmin, studentA.id);
      const fromB = await getStudent(superAdmin, studentB.id);

      assert.equal(fromA.admNo, 'TEN-A-001');
      assert.equal(fromB.admNo, 'TEN-B-001');
    });

    test('financial records: School B admin cannot reach School A\'s student payments', async () => {
      await activateTestSchool('SCH-A-TENANT-TEST');

      await recordPayment(accountantA, {
        studentId: studentA.id,
        amount: 5000,
        method: 'mpesa',
        reference: 'QWERTY123',
        term: 'Term 2 2025'
      });

      await assert.rejects(
        () => getPaymentsForStudent(adminB, studentA.id),
        /different school/
      );
    });

    test('financial records: School A can read its own payment and the amount round-trips correctly through encryption', async () => {
      const payments = await getPaymentsForStudent(accountantA, studentA.id);

      assert.equal(payments.length, 1);
      assert.equal(payments[0].amount, 5000);
      assert.equal(payments[0].reference, 'QWERTY123');
    });

    test('school config: School A\'s settings never leak into School B\'s config read', async () => {
      await updateSchoolConfig(adminA, {
        schoolName: 'School A Official Name'
      });

      const configA = await getSchoolConfig(adminA);
      const configB = await getSchoolConfig(adminB);

      assert.equal(configA.schoolName, 'School A Official Name');
      assert.notEqual(configB.schoolName, 'School A Official Name');
    });

    test('user directory: School A admin only sees School A\'s own users', async () => {
      const usersForA = await listUsersForSchool(adminA);

      assert.ok(
        usersForA.every(user => user.schoolId === 'SCH-A-TENANT-TEST')
      );

      assert.ok(
        !usersForA.some(user => user.email === 'adminb@tenant.test')
      );
    });

    test('user directory: super_admin sees users across every school', async () => {
      const allUsers = await listUsersForSchool(superAdmin);
      const emails = allUsers.map(user => user.email);

      assert.ok(emails.includes('admina@tenant.test'));
      assert.ok(emails.includes('adminb@tenant.test'));
    });

    test('a school admin cannot register another admin or super_admin account', async () => {
      await assert.rejects(
        () =>
          registerUser(adminA, {
            email: 'sneaky@tenant.test',
            password: 'Passw0rd1',
            role: 'admin',
            schoolId: 'SCH-A-TENANT-TEST',
            name: 'Sneaky'
          }),
        /Only super_admin/
      );

      await assert.rejects(
        () =>
          registerUser(adminA, {
            email: 'sneaky2@tenant.test',
            password: 'Passw0rd1',
            role: 'super_admin',
            name: 'Sneaky'
          }),
        /Only super_admin/
      );
    });

    test('a school admin cannot plant a user into a DIFFERENT school by passing another schoolId', async () => {
      const created = await registerUser(adminA, {
        email: 'teacherx@tenant.test',
        password: 'Passw0rd1',
        role: 'teacher',
        schoolId: 'SCH-B-TENANT-TEST',
        name: 'Teacher X'
      });

      assert.equal(created.schoolId, 'SCH-A-TENANT-TEST');
    });
  }
);
