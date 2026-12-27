import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut, dbGetAll } from '../www/core/db.js';
import { createStudent, updateStudent } from '../www/modules/students.js';

describe('Atomic school admission-number and KNEC identity uniqueness', () => {
  const schoolA = { id: 'super-a', role: 'super_admin', schoolId: 'SCH-IDENTITY-A' };
  const schoolB = { id: 'super-b', role: 'super_admin', schoolId: 'SCH-IDENTITY-B' };

  before(async () => {
    await resetTestEnvironment();
  });

  test('concurrent enrolments cannot save the same normalized admission number in one school', async () => {
    const attempts = await Promise.allSettled([
      createStudent(schoolA, {
        admNo: 'adm 001', firstName: 'Alice', lastName: 'One', grade: 8, class: 'East'
      }),
      createStudent(schoolA, {
        admNo: 'ADM001', firstName: 'Brian', lastName: 'Two', grade: 8, class: 'West'
      })
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(attempts.filter(result => result.status === 'rejected').length, 1);
    const saved = await dbGetAll('students');
    assert.equal(saved.filter(student =>
      student.schoolId === schoolA.schoolId &&
      student.admNo.replace(/\s+/g, '').toUpperCase() === 'ADM001'
    ).length, 1);
  });

  test('the same admission number remains valid in a different school', async () => {
    const saved = await createStudent(schoolB, {
      admNo: 'ADM001', firstName: 'Carol', lastName: 'Three', grade: 8, class: 'North'
    });
    assert.equal(saved.schoolId, schoolB.schoolId);
  });

  test('archived learner admission numbers cannot be reused', async () => {
    await dbPut('archived_students', {
      id: 'archived-identity-1',
      schoolId: schoolA.schoolId,
      admNo: 'OLD-009',
      firstName: 'Archived',
      lastName: 'Learner'
    });
    await assert.rejects(
      () => createStudent(schoolA, {
        admNo: 'old-009', firstName: 'New', lastName: 'Learner', grade: 8, class: 'East'
      }),
      /belongs to an archived learner/
    );
  });

  test('editing a learner cannot claim another active learner admission number', async () => {
    const first = await createStudent(schoolA, {
      admNo: 'EDIT-001', firstName: 'David', lastName: 'One', grade: 8, class: 'East'
    });
    const second = await createStudent(schoolA, {
      admNo: 'EDIT-002', firstName: 'Eunice', lastName: 'Two', grade: 8, class: 'West'
    });
    await assert.rejects(
      () => updateStudent(schoolA, second.id, { admNo: 'edit-001' }),
      /already used in your school/
    );
    const unchanged = await dbGetAll('students');
    assert.equal(unchanged.find(student => student.id === first.id).admNo, 'EDIT-001');
    assert.equal(unchanged.find(student => student.id === second.id).admNo, 'EDIT-002');
  });

  test('concurrent KNEC number assignment is globally unique across schools', async () => {
    const attempts = await Promise.allSettled([
      createStudent(schoolA, {
        admNo: 'KNEC-A-001', knecNumber: ' kn 777 ', firstName: 'Faith', lastName: 'One', grade: 8, class: 'East'
      }),
      createStudent(schoolB, {
        admNo: 'KNEC-B-001', knecNumber: 'KN777', firstName: 'George', lastName: 'Two', grade: 8, class: 'West'
      })
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(attempts.filter(result => result.status === 'rejected').length, 1);
    const saved = await dbGetAll('students');
    assert.equal(saved.filter(student => student.knecNumber === 'KN777').length, 1);
  });

  test('a learner can retain their own admission number and KNEC number while editing', async () => {
    const learner = await createStudent(schoolA, {
      admNo: 'KEEP-001', knecNumber: 'KN888', firstName: 'Hannah', lastName: 'One', grade: 8, class: 'East'
    });
    const updated = await updateStudent(schoolA, learner.id, {
      firstName: 'Hannah Updated', admNo: 'KEEP 001', knecNumber: 'KN888'
    });
    assert.equal(updated.admNo, 'KEEP 001');
    assert.equal(updated.knecNumber, 'KN888');
  });
});
