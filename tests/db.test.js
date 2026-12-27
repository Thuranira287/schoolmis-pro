import '../tests/setup.js';
import { test, describe } from 'node:test';
import { setCookie } from '../www/security/cookies.js';
import assert from 'node:assert/strict';
import {
  dbPut, dbGet, dbGetAll, dbBulkPut, dbDelete,
  dbQueryByIndex, dbGetAllForSchool, dbCount, dbClear,
  exportAllData, importAllData
} from '../www/core/db.js';

describe('core/db.js — CRUD layer', () => {
  test('dbPut auto-generates an id and createdAt/updatedAt timestamps', async () => {
    const saved = await dbPut('students', { admNo: 'DB-T-001', firstName: 'Test', lastName: 'One', schoolId: 'SCH-X' });
    assert.ok(saved.id, 'expected an auto-generated id');
    assert.ok(saved.createdAt);
    assert.ok(saved.updatedAt);
  });

  test('dbGet retrieves exactly what was saved', async () => {
    const saved = await dbPut('teachers', { firstName: 'Jane', lastName: 'Doe', email: 'jane.db.test@example.com', schoolId: 'SCH-X' });
    const fetched = await dbGet('teachers', saved.id);
    assert.equal(fetched.email, 'jane.db.test@example.com');
  });

  test('dbGet on a missing id returns null, not an error', async () => {
    const result = await dbGet('students', 'does-not-exist');
    assert.equal(result, null);
  });

  test('dbQueryByIndex finds records by a secondary index', async () => {
    const saved = await dbPut('students', { admNo: 'DB-T-IDX-01', firstName: 'Idx', lastName: 'Test', schoolId: 'SCH-X' });
    const matches = await dbQueryByIndex('students', 'schoolId_admNo', ['SCH-X', 'DB-T-IDX-01']);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, saved.id);
  });

  test('dbGetAllForSchool only returns records for that schoolId', async () => {
    await dbPut('students', { admNo: 'DB-T-SCH-A1', firstName: 'A', lastName: 'One', schoolId: 'SCH-A-DBTEST' });
    await dbPut('students', { admNo: 'DB-T-SCH-A2', firstName: 'A', lastName: 'Two', schoolId: 'SCH-A-DBTEST' });
    await dbPut('students', { admNo: 'DB-T-SCH-B1', firstName: 'B', lastName: 'One', schoolId: 'SCH-B-DBTEST' });

    const schoolA = await dbGetAllForSchool('students', 'SCH-A-DBTEST');
    const schoolB = await dbGetAllForSchool('students', 'SCH-B-DBTEST');

    assert.equal(schoolA.length, 2);
    assert.equal(schoolB.length, 1);
    assert.ok(schoolA.every(s => s.schoolId === 'SCH-A-DBTEST'));
  });

  test('dbBulkPut inserts many records in one transaction', async () => {
    const count = await dbBulkPut('marks', [
      { id: 'bulk-1', studentId: 'x', subject: 'Math', score: 80, schoolId: 'SCH-X' },
      { id: 'bulk-2', studentId: 'x', subject: 'English', score: 70, schoolId: 'SCH-X' }
    ]);
    assert.equal(count, 2);
    assert.ok(await dbGet('marks', 'bulk-1'));
    assert.ok(await dbGet('marks', 'bulk-2'));
  });

  test('dbDelete removes a record', async () => {
    const saved = await dbPut('payments', { studentId: 'x', schoolId: 'SCH-X', amount: 100 });
    await dbDelete('payments', saved.id);
    assert.equal(await dbGet('payments', saved.id), null);
  });

  test('dbCount reflects the number of records in a store', async () => {
    await dbClear('audit_logs');
    await dbPut('audit_logs', { userId: 'u1', action: 'test' });
    await dbPut('audit_logs', { userId: 'u2', action: 'test' });
    assert.equal(await dbCount('audit_logs'), 2);
  });

  test('dbPut rejects an unknown store name', async () => {
    await assert.rejects(() => dbPut('not_a_real_store', {}));
  });

  test('school backup exports only the signed-in tenant and restores its records', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));

    await dbClear('students');
    await dbClear('settings');
    await dbPut('students', {
      id: 'backup-student-a',
      schoolId: 'SCH-BACKUP',
      admNo: 'BK-001',
      firstName: 'Backup',
      lastName: 'Learner'
    });
    await dbPut('students', {
      id: 'backup-student-b',
      schoolId: 'SCH-OTHER',
      admNo: 'BK-002',
      firstName: 'Other',
      lastName: 'School'
    });
    await dbPut('settings', {
      key: 'school:SCH-BACKUP:config',
      value: { schoolName: 'Backup School' }
    });
    await dbPut('settings', {
      key: 'school:SCH-OTHER:config',
      value: { schoolName: 'Other School' }
    });
    await dbPut('users', {
      id: 'backup-user-secret',
      schoolId: 'SCH-BACKUP',
      email: 'private@example.test',
      passwordHash: 'must-not-export',
      passwordSalt: 'must-not-export'
    });

    const dump = JSON.parse(await exportAllData());
    assert.equal(dump.format, 'school-mis-pro-backup');
    assert.equal(dump.schoolId, 'SCH-BACKUP');
    assert.deepEqual(dump.stores.students.map(row => row.id), ['backup-student-a']);
    assert.equal(dump.stores.settings.length, 1);
    assert.equal(Object.hasOwn(dump.stores, 'users'), false);

    await dbDelete('students', 'backup-student-a');
    await dbDelete('settings', 'school:SCH-BACKUP:config');
    const restored = await importAllData(dump);
    assert.equal(restored.imported, 2);
    assert.equal((await dbGet('students', 'backup-student-a')).schoolId, 'SCH-BACKUP');
    assert.deepEqual(
      (await dbGet('settings', 'school:SCH-BACKUP:config')).value,
      { schoolName: 'Backup School' }
    );
    assert.equal((await dbGet('students', 'backup-student-b')).schoolId, 'SCH-OTHER');
    assert.equal((await dbGet('settings', 'school:SCH-OTHER:config')).value.schoolName, 'Other School');
  });

  test('backup and restore are restricted to school admins and platform super admins', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'student-backup-user',
      role: 'student',
      schoolId: 'SCH-BACKUP'
    }));
    await assert.rejects(() => exportAllData(), /Only a school admin or platform super admin/);
    await assert.rejects(() => importAllData({
      format: 'school-mis-pro-backup', version: 1, schoolId: 'SCH-BACKUP', stores: { students: [] }
    }), /Only a school admin or platform super admin/);
  });

  test('restore reconciles archive-linked portal accounts without overriding manual deactivation', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));
    await dbClear('students');
    await dbClear('archived_students');
    await dbPut('users', {
      id: 'restore-portal-user',
      schoolId: 'SCH-BACKUP',
      studentId: 'restore-active-learner',
      active: false,
      archivedStudent: true,
      archivedPortalWasActive: true
    });
    await dbPut('users', {
      id: 'restore-archived-portal-user',
      schoolId: 'SCH-BACKUP',
      studentId: 'restore-archived-learner',
      active: true,
      archivedStudent: false
    });
    await dbPut('users', {
      id: 'manual-disabled-portal-user',
      schoolId: 'SCH-BACKUP',
      studentId: 'restore-manual-disabled',
      active: false,
      archivedStudent: false
    });

    await importAllData({
      format: 'school-mis-pro-backup',
      version: 1,
      schoolId: 'SCH-BACKUP',
      stores: {
        students: [{
          id: 'restore-active-learner',
          schoolId: 'SCH-BACKUP',
          admNo: 'RESTORE-ACTIVE-1'
        }],
        archived_students: [{
          id: 'restore-archived-learner',
          schoolId: 'SCH-BACKUP',
          admNo: 'RESTORE-ARCHIVED-1'
        }]
      }
    });

    const restoredPortal = await dbGet('users', 'restore-portal-user');
    assert.equal(restoredPortal.active, true);
    assert.equal(restoredPortal.archivedStudent, false);

    const archivedPortal = await dbGet('users', 'restore-archived-portal-user');
    assert.equal(archivedPortal.active, false);
    assert.equal(archivedPortal.archivedStudent, true);

    const manuallyDisabledPortal = await dbGet('users', 'manual-disabled-portal-user');
    assert.equal(manuallyDisabledPortal.active, false);
    assert.equal(manuallyDisabledPortal.archivedStudent, false);
  });

  test('school restore rejects cross-tenant records before writing anything', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));
    const malicious = {
      format: 'school-mis-pro-backup',
      version: 1,
      schoolId: 'SCH-BACKUP',
      stores: {
        students: [{
          id: 'should-not-restore',
          schoolId: 'SCH-OTHER',
          admNo: 'BAD-001'
        }]
      }
    };

    await assert.rejects(
      () => importAllData(malicious),
      /outside the selected school/
    );
    assert.equal(await dbGet('students', 'should-not-restore'), null);
  });

  test('backup restore reconciles the active and archived copy of the same learner', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));
    await dbClear('students');
    await dbClear('archived_students');

    await dbPut('archived_students', {
      id: 'backup-transition-1',
      schoolId: 'SCH-BACKUP',
      admNo: 'BK-RESTORE-1',
      firstName: 'Returning',
      lastName: 'Learner'
    });
    await importAllData({
      format: 'school-mis-pro-backup',
      version: 1,
      schoolId: 'SCH-BACKUP',
      stores: {
        students: [{
          id: 'backup-transition-1',
          schoolId: 'SCH-BACKUP',
          admNo: 'BK-RESTORE-1',
          firstName: 'Returning',
          lastName: 'Learner'
        }]
      }
    });
    assert.ok(await dbGet('students', 'backup-transition-1'));
    assert.equal(await dbGet('archived_students', 'backup-transition-1'), null);

    await importAllData({
      format: 'school-mis-pro-backup',
      version: 1,
      schoolId: 'SCH-BACKUP',
      stores: {
        archived_students: [{
          id: 'backup-transition-1',
          schoolId: 'SCH-BACKUP',
          admNo: 'BK-RESTORE-1',
          firstName: 'Returning',
          lastName: 'Learner',
          archivedAt: '2026-12-27T00:00:00.000Z'
        }]
      }
    });
    assert.equal(await dbGet('students', 'backup-transition-1'), null);
    assert.ok(await dbGet('archived_students', 'backup-transition-1'));
  });

  test('backup restore rejects duplicate active/archived learner identity before writing', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));
    await assert.rejects(
      () => importAllData({
        format: 'school-mis-pro-backup',
        version: 1,
        schoolId: 'SCH-BACKUP',
        stores: {
          students: [{
            id: 'duplicate-active',
            schoolId: 'SCH-BACKUP',
            admNo: 'BK-DUP-1'
          }],
          archived_students: [{
            id: 'duplicate-archived',
            schoolId: 'SCH-BACKUP',
            admNo: 'BK- DUP-1'
          }]
        }
      }),
      /duplicate admission numbers/
    );
    assert.equal(await dbGet('students', 'duplicate-active'), null);
    assert.equal(await dbGet('archived_students', 'duplicate-archived'), null);

    await dbPut('students', {
      id: 'backup-existing-admission',
      schoolId: 'SCH-BACKUP',
      admNo: 'BK-EXISTING-1',
      firstName: 'Existing',
      lastName: 'Learner'
    });
    await assert.rejects(
      () => importAllData({
        format: 'school-mis-pro-backup',
        version: 1,
        schoolId: 'SCH-BACKUP',
        stores: {
          students: [{
            id: 'backup-new-duplicate',
            schoolId: 'SCH-BACKUP',
            admNo: 'BK- EXISTING-1',
            firstName: 'New',
            lastName: 'Learner'
          }]
        }
      }),
      /duplicate an admission number/
    );
    assert.equal(await dbGet('students', 'backup-new-duplicate'), null);
  });

  test('school restore rejects backups belonging to another school', async () => {
    setCookie('mis_session', JSON.stringify({
      id: 'backup-admin',
      role: 'admin',
      schoolId: 'SCH-BACKUP'
    }));
    await assert.rejects(
      () => importAllData({
        format: 'school-mis-pro-backup',
        version: 1,
        schoolId: 'SCH-OTHER',
        stores: { students: [] }
      }),
      /school identity is invalid/
    );
  });
});
