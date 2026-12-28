import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut } from '../www/core/db.js';
import { listStudents } from '../www/modules/students.js';
import {
  canDownloadReports,
  canDownloadReportForStudent,
  getAssignedClassTeacherStreams,
  teacherCoversReportStudent
} from '../www/core/class-teacher.js';

const schoolId = 'SCHOOL-REPORT-ASSIGNMENT';
const eastTeacher = { id: 'east-report-user', role: 'teacher', email: 'east.report@test.local', schoolId };
const westTeacher = { id: 'west-report-user', role: 'teacher', email: 'west.report@test.local', schoolId };
const legacyTeacher = { id: 'legacy-report-user', role: 'teacher', email: 'legacy.report@test.local', schoolId };

before(async () => {
  await resetTestEnvironment();
  await dbPut('teachers', {
    id: 'profile-east-report', schoolId, email: eastTeacher.email,
    classesTaught: ['Grade 8 West'], classTeacherClasses: ['Grade 8 East']
  });
  await dbPut('teachers', {
    id: 'profile-west-report', schoolId, email: westTeacher.email,
    classesTaught: ['Grade 8 East'], classTeacherClasses: []
  });
  await dbPut('teachers', {
    id: 'profile-legacy-report', schoolId, email: legacyTeacher.email,
    classesTaught: ['Grade 9 North']
  });
});

describe('Explicit class-teacher report-card assignments', () => {
  const east = { id: 'student-east', schoolId, grade: 8, class: 'East' };
  const west = { id: 'student-west', schoolId, grade: 8, class: 'West' };
  const north = { id: 'student-north', schoolId, grade: 9, class: 'North' };

  test('report batch permission is based on explicit assignment, not subject/class teaching scope', async () => {
    assert.equal(await canDownloadReports(eastTeacher), true);
    assert.equal(await canDownloadReportForStudent(eastTeacher, east), true);
    assert.equal(await canDownloadReportForStudent(eastTeacher, west), false);
  });

  test('an explicit empty assignment denies report downloads even when classesTaught is populated', async () => {
    assert.deepEqual(await getAssignedClassTeacherStreams(westTeacher), []);
    assert.equal(await canDownloadReports(westTeacher), false);
    assert.equal(await canDownloadReportForStudent(westTeacher, east), false);
  });

  test('legacy teacher records without the new field retain their existing scope', async () => {
    assert.deepEqual(await getAssignedClassTeacherStreams(legacyTeacher), ['Grade 9 North']);
    assert.equal(await canDownloadReportForStudent(legacyTeacher, north), true);
    assert.equal(await canDownloadReportForStudent(legacyTeacher, east), false);
  });

  test('report-card student listing uses the explicit class-teacher assignment', async () => {
    await dbPut('students', east);
    await dbPut('students', west);
    const result = await listStudents(eastTeacher, { pageSize: 50, reportCardScope: true });
    assert.deepEqual(result.results.map(row => row.id), ['student-east']);
  });

  test('grade and stream are both enforced for explicit assignments', async () => {
    assert.equal(await teacherCoversReportStudent(eastTeacher, { ...east, grade: 9 }), false);
    assert.equal(await teacherCoversReportStudent(eastTeacher, { ...east, class: 'West' }), false);
  });

  test('administrators retain school-wide report access', async () => {
    assert.equal(await canDownloadReports({ role: 'admin', schoolId }), true);
    assert.equal(await canDownloadReportForStudent({ role: 'principal', schoolId }, west), true);
  });
});
