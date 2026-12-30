import '../tests/setup.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut } from '../www/core/db.js';
import { getStudent, listStudents, getStudentByAdmNo } from '../www/modules/students.js';

const teacher = {
  id: 'teacher-user-scope',
  role: 'teacher',
  email: 'assigned.teacher@example.test',
  schoolId: 'SCHOOL-TEACHER-SCOPE'
};

before(async () => {
  await resetTestEnvironment();
  await dbPut('teachers', {
    id: 'teacher-profile-scope',
    schoolId: teacher.schoolId,
    email: teacher.email,
    firstName: 'Assigned',
    lastName: 'Teacher',
    classesTaught: ['Grade 8 East']
  });
  await dbPut('students', {
    id: 'learner-in-scope',
    schoolId: teacher.schoolId,
    admNo: 'T-SCOPE-001',
    firstName: 'In',
    lastName: 'Scope',
    grade: 8,
    class: 'East'
  });
  await dbPut('students', {
    id: 'learner-out-of-scope',
    schoolId: teacher.schoolId,
    admNo: 'T-SCOPE-002',
    firstName: 'Out',
    lastName: 'Scope',
    grade: 8,
    class: 'West'
  });
  await dbPut('students', {
    id: 'learner-other-grade',
    schoolId: teacher.schoolId,
    admNo: 'T-SCOPE-003',
    firstName: 'Other',
    lastName: 'Grade',
    grade: 9,
    class: 'East'
  });
});

test('teacher learner list contains only assigned Grade/Stream learners', async () => {
  const result = await listStudents(teacher);
  assert.deepEqual(result.results.map(row => row.id), ['learner-in-scope']);
  assert.equal(result.total, 1);
});

test('teacher cannot retrieve an unassigned learner by direct ID', async () => {
  await assert.rejects(
    () => getStudent(teacher, 'learner-out-of-scope'),
    /assigned Grade\/Stream groups/
  );
  await assert.rejects(
    () => getStudent(teacher, 'learner-other-grade'),
    /assigned Grade\/Stream groups/
  );
});

test('teacher admission-number lookup respects the same assignment boundary', async () => {
  assert.equal((await getStudentByAdmNo(teacher, 'T-SCOPE-001')).id, 'learner-in-scope');
  await assert.rejects(
    () => getStudentByAdmNo(teacher, 'T-SCOPE-002'),
    /assigned Grade\/Stream groups/
  );
});
