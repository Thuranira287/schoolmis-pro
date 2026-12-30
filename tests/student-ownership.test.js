import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut } from '../www/core/db.js';
import { getStudent, listStudents, getStudentByAdmNo } from '../www/modules/students.js';
import { getMarksForStudent, getMarksForSchool } from '../www/modules/marks.js';
import { getAttendanceForStudent, getAttendanceForDate, getTeacherAttendanceReport } from '../www/modules/attendance.js';

describe('Student account ownership and privacy boundaries', () => {
  const linkedStudent = {
    id: 'student-user-a',
    role: 'student',
    schoolId: 'SCH-OWNERSHIP-A',
    studentId: 'learner-a'
  };
  const unlinkedStudent = {
    id: 'student-user-unlinked',
    role: 'student',
    schoolId: 'SCH-OWNERSHIP-A'
  };

  before(async () => {
    await resetTestEnvironment();
    await dbPut('students', {
      id: 'learner-a',
      schoolId: 'SCH-OWNERSHIP-A',
      admNo: 'A-001',
      firstName: 'Alice',
      lastName: 'Learner',
      grade: 8,
      class: 'East'
    });
    await dbPut('students', {
      id: 'learner-b',
      schoolId: 'SCH-OWNERSHIP-A',
      admNo: 'A-002',
      firstName: 'Brian',
      lastName: 'Learner',
      grade: 8,
      class: 'West'
    });
    await dbPut('students', {
      id: 'learner-c',
      schoolId: 'SCH-OWNERSHIP-B',
      admNo: 'B-001',
      firstName: 'Carol',
      lastName: 'Learner',
      grade: 9,
      class: 'North'
    });

    await dbPut('marks', {
      id: 'mark-a',
      schoolId: 'SCH-OWNERSHIP-A',
      studentId: 'learner-a',
      subject: 'Mathematics',
      score: 80,
      term: 'Term 1'
    });
    await dbPut('marks', {
      id: 'mark-b',
      schoolId: 'SCH-OWNERSHIP-A',
      studentId: 'learner-b',
      subject: 'Mathematics',
      score: 70,
      term: 'Term 1'
    });
    await dbPut('attendance', {
      id: 'attendance-a',
      schoolId: 'SCH-OWNERSHIP-A',
      studentId: 'learner-a',
      date: '2026-12-27',
      status: 'present'
    });
    await dbPut('attendance', {
      id: 'attendance-b',
      schoolId: 'SCH-OWNERSHIP-A',
      studentId: 'learner-b',
      date: '2026-12-27',
      status: 'absent'
    });
  });

  test('linked student can retrieve only their own learner record', async () => {
    const own = await getStudent(linkedStudent, 'learner-a');
    assert.equal(own.id, 'learner-a');
    await assert.rejects(() => getStudent(linkedStudent, 'learner-b'), /own learner record/);
  });

  test('student list contains only the linked learner', async () => {
    const result = await listStudents(linkedStudent);
    assert.deepEqual(result.results.map(student => student.id), ['learner-a']);
  });

  test('admission-number lookup cannot reveal another learner in the same school', async () => {
    const own = await getStudentByAdmNo(linkedStudent, 'A-001');
    assert.equal(own.id, 'learner-a');
    await assert.rejects(() => getStudentByAdmNo(linkedStudent, 'A-002'), /own learner record/);
  });

  test('linked student can read only their own marks and cannot access the school marks register', async () => {
    const own = await getMarksForStudent(linkedStudent, 'learner-a');
    assert.deepEqual(own.map(mark => mark.id), ['mark-a']);
    await assert.rejects(() => getMarksForStudent(linkedStudent, 'learner-b'), /own marks/);
    await assert.rejects(() => getMarksForSchool(linkedStudent), /only view their own marks/);
  });

  test('linked student can read only their own attendance and cannot access school or staff registers', async () => {
    const own = await getAttendanceForStudent(linkedStudent, 'learner-a');
    assert.deepEqual(own.map(record => record.id), ['attendance-a']);
    await assert.rejects(() => getAttendanceForStudent(linkedStudent, 'learner-b'), /own attendance/);
    await assert.rejects(() => getAttendanceForDate(linkedStudent, '2026-12-27'), /only view their own attendance/);
    await assert.rejects(() => getTeacherAttendanceReport(linkedStudent), /cannot access staff attendance/);
  });

  test('unlinked student account cannot use a missing studentId to read another learner', async () => {
    await assert.rejects(() => getStudent(unlinkedStudent, 'learner-a'), /not linked/);
    await assert.rejects(() => listStudents(unlinkedStudent), /not linked/);
    await assert.rejects(() => getMarksForStudent(unlinkedStudent, 'learner-a'), /own marks/);
    await assert.rejects(() => getAttendanceForStudent(unlinkedStudent, 'learner-a'), /own attendance/);
  });

  test('student linked to another school cannot cross the school boundary', async () => {
    const wrongSchool = { ...linkedStudent, schoolId: 'SCH-OWNERSHIP-B', studentId: 'learner-a' };
    await assert.rejects(() => getStudent(wrongSchool, 'learner-a'), /different school/);
    await assert.rejects(() => getMarksForStudent(wrongSchool, 'learner-a'), /different school/);
    await assert.rejects(() => getAttendanceForStudent(wrongSchool, 'learner-a'), /different school/);
  });
});
