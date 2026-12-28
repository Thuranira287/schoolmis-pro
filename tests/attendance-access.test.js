import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import { dbPut } from '../www/core/db.js';
import { seedTestSchool } from './helpers/schools.js';
import { getAttendanceForDate, getAttendanceForStudent } from '../www/modules/attendance.js';

describe('Class-teacher attendance access boundaries', () => {
  let assignedTeacher;
  let unassignedTeacher;
  let eastStudent;
  let westStudent;
  const date = '2026-12-27';

  before(async () => {
    await resetTestEnvironment();
    const superAdmin = await bootstrapFirstSuperAdmin({
      email: 'attendance-access-super@test.local',
      password: 'Sup3rSecret1',
      name: 'Attendance Access Super Admin'
    });
    await seedTestSchool({
      adminKey: 'SCH-ATTENDANCE-ACCESS',
      name: 'Attendance Access Test School'
    });

    assignedTeacher = await registerUser(superAdmin, {
      email: 'east.teacher@test.local',
      password: 'Passw0rd1',
      role: 'teacher',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      name: 'East Teacher'
    });
    unassignedTeacher = await registerUser(superAdmin, {
      email: 'unassigned.teacher@test.local',
      password: 'Passw0rd1',
      role: 'teacher',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      name: 'Unassigned Teacher'
    });

    await dbPut('teachers', {
      id: 'attendance-profile-east',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      email: assignedTeacher.email,
      firstName: 'East',
      lastName: 'Teacher',
      subjects: ['Mathematics'],
      classesTaught: ['Grade 8 East']
    });
    await dbPut('teachers', {
      id: 'attendance-profile-unassigned',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      email: unassignedTeacher.email,
      firstName: 'Unassigned',
      lastName: 'Teacher',
      subjects: [],
      classesTaught: []
    });

    eastStudent = await dbPut('students', {
      id: 'attendance-student-east',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      firstName: 'East',
      lastName: 'Learner',
      grade: 8,
      class: 'East'
    });
    westStudent = await dbPut('students', {
      id: 'attendance-student-west',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      firstName: 'West',
      lastName: 'Learner',
      grade: 8,
      class: 'West'
    });

    await dbPut('attendance', {
      id: 'attendance-east-record',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      studentId: eastStudent.id,
      date,
      status: 'present'
    });
    await dbPut('attendance', {
      id: 'attendance-west-record',
      schoolId: 'SCH-ATTENDANCE-ACCESS',
      studentId: westStudent.id,
      date,
      status: 'absent'
    });
  });

  test('class teacher sees only attendance for assigned Grade/Stream on a date', async () => {
    const rows = await getAttendanceForDate(assignedTeacher, date);
    assert.deepEqual(rows.map(row => row.id), ['attendance-east-record']);
  });

  test('class teacher can view attendance for a learner in the assigned group', async () => {
    const rows = await getAttendanceForStudent(assignedTeacher, eastStudent.id);
    assert.deepEqual(rows.map(row => row.id), ['attendance-east-record']);
  });

  test('class teacher cannot view attendance for a learner in another stream', async () => {
    await assert.rejects(
      () => getAttendanceForStudent(assignedTeacher, westStudent.id),
      /assigned Grade\/Stream/
    );
  });

  test('teacher without a class assignment cannot view all school attendance', async () => {
    await assert.rejects(
      () => getAttendanceForDate(unassignedTeacher, date),
      /Only class teachers/
    );
  });
});
