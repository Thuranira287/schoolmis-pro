import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut, dbGet, dbGetAllForSchool } from '../www/core/db.js';
import { archiveStudentsByGrade, restoreArchivedStudent } from '../www/modules/archive.js';

describe('Atomic learner archive and restore transitions', () => {
  const user = { id: 'archive-admin', role: 'admin', schoolId: 'SCH-ARCHIVE-TEST' };

  before(async () => {
    await resetTestEnvironment();
    await dbPut('students', {
      id: 'archive-student-1',
      schoolId: user.schoolId,
      admNo: 'ARC-001',
      firstName: 'Archive',
      lastName: 'Learner',
      grade: 12,
      class: '12 East'
    });
    await dbPut('users', {
      id: 'archive-portal-user',
      schoolId: user.schoolId,
      studentId: 'archive-student-1',
      email: 'archive.portal@example.test',
      active: true,
      archivedStudent: false
    });
  });

  test('archiving atomically moves the learner and disables their linked portal account', async () => {
    const archived = await archiveStudentsByGrade(user, {
      grade: 12,
      stream: '12 East',
      reason: 'graduated'
    });

    assert.equal(archived.length, 1);
    assert.equal(await dbGet('students', 'archive-student-1'), null);

    const stored = await dbGet('archived_students', 'archive-student-1');
    assert.equal(stored.schoolId, user.schoolId);

    const portal = await dbGet('users', 'archive-portal-user');
    assert.equal(portal.active, false);
    assert.equal(portal.archivedStudent, true);
  });

  test('restoring atomically moves the learner back and re-enables their linked portal account', async () => {
    const restored = await restoreArchivedStudent(user, 'archive-student-1');

    assert.equal(restored.id, 'archive-student-1');
    assert.equal(await dbGet('archived_students', 'archive-student-1'), null);

    const active = await dbGet('students', 'archive-student-1');
    assert.equal(active.schoolId, user.schoolId);

    const portal = await dbGet('users', 'archive-portal-user');
    assert.equal(portal.active, true);
    assert.equal(portal.archivedStudent, false);
  });

  test('restore refuses an admission number already used by another active learner', async () => {
    await archiveStudentsByGrade(user, { grade: 12, stream: '12 East' });
    await dbPut('students', {
      id: 'archive-student-conflict',
      schoolId: user.schoolId,
      admNo: 'ARC-001',
      firstName: 'Conflicting',
      lastName: 'Learner',
      grade: 9,
      class: '9 West'
    });

    await assert.rejects(
      () => restoreArchivedStudent(user, 'archive-student-1'),
      /already active/
    );
    assert.equal(await dbGet('students', 'archive-student-1'), null);
    assert.equal((await dbGetAllForSchool('archived_students', user.schoolId)).length, 1);
  });
});
