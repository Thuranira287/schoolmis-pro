import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut, dbGetAll } from '../www/core/db.js';
import { markAttendance } from '../www/modules/attendance.js';

describe('Daily learner attendance uniqueness', () => {
  const admin = { id: 'attendance-admin', role: 'admin', schoolId: 'SCH-ATTENDANCE-UNIQUE' };
  const date = '2026-12-27';

  before(async () => {
    await resetTestEnvironment();
    await dbPut('students', {
      id: 'attendance-unique-student',
      schoolId: admin.schoolId,
      admNo: 'ATT-001',
      firstName: 'Anne',
      lastName: 'Learner',
      grade: 8,
      class: 'East'
    });
  });

  test('concurrent attendance submissions create only one row per learner and date', async () => {
    const results = await Promise.all([
      markAttendance(admin, {
        studentId: 'attendance-unique-student', date, status: 'present', note: 'Morning register'
      }),
      markAttendance(admin, {
        studentId: 'attendance-unique-student', date, status: 'late', note: 'Updated register'
      })
    ]);
    assert.equal(results[0].id, results[1].id);
    const rows = await dbGetAll('attendance');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].studentId, 'attendance-unique-student');
    assert.equal(rows[0].date, date);
    assert.ok(['present', 'late'].includes(rows[0].status));
  });

  test('re-marking the same day updates the existing record instead of adding another', async () => {
    const first = await markAttendance(admin, {
      studentId: 'attendance-unique-student', date: '2026-12-28', status: 'absent'
    });
    const second = await markAttendance(admin, {
      studentId: 'attendance-unique-student', date: '2026-12-28', status: 'excused', note: 'Approved'
    });
    assert.equal(first.id, second.id);
    assert.equal(second.status, 'excused');
    assert.equal(second.note, 'Approved');
    const rows = await dbGetAll('attendance');
    assert.equal(rows.filter(row => row.date === '2026-12-28').length, 1);
  });

  test('rejects invalid or impossible calendar dates', async () => {
    await assert.rejects(
      () => markAttendance(admin, {
        studentId: 'attendance-unique-student', date: '27/12/2026', status: 'present'
      }),
      /YYYY-MM-DD/
    );
    await assert.rejects(
      () => markAttendance(admin, {
        studentId: 'attendance-unique-student', date: '2026-02-30', status: 'present'
      }),
      /valid calendar date/
    );
  });
});
