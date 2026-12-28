import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut } from '../www/core/db.js';
import { rankStudentsInClass, positionInClass, gradeDistributionForClass } from '../www/modules/analytics.js';

describe('Grade and Stream scoped class ranking', () => {
  const admin = { id: 'ranking-admin', role: 'admin', schoolId: 'SCH-RANKING-TEST' };
  let gradeEightEast;

  before(async () => {
    await resetTestEnvironment();
    const learners = [
      { id: 'rank-g8-east', grade: 8, class: 'East', firstName: 'Alice' },
      { id: 'rank-g7-east', grade: 7, class: 'East', firstName: 'Brian' },
      { id: 'rank-g8-west', grade: 8, class: 'West', firstName: 'Carol' }
    ];
    for (const learner of learners) {
      await dbPut('students', {
        ...learner,
        schoolId: admin.schoolId,
        admNo: learner.id,
        lastName: 'Learner'
      });
    }
    gradeEightEast = learners[0];

    const scores = [
      ['rank-g8-east', 'Mathematics', 50],
      ['rank-g8-east', 'English', 50],
      ['rank-g7-east', 'Mathematics', 100],
      ['rank-g7-east', 'English', 100],
      ['rank-g8-west', 'Mathematics', 80],
      ['rank-g8-west', 'English', 80]
    ];
    for (const [studentId, subject, score] of scores) {
      await dbPut('marks', {
        id: `mark-${studentId}-${subject}`,
        schoolId: admin.schoolId,
        studentId,
        subject,
        score,
        grade: score >= 75 ? 'EE' : score >= 41 ? 'ME' : score >= 21 ? 'AE' : 'BE',
        term: 'Term 1'
      });
    }
  });

  test('Grade 8 East ranking excludes Grade 7 East and Grade 8 West', async () => {
    const ranked = await rankStudentsInClass(admin, 'Grade 8 - East');
    assert.deepEqual(ranked.map(row => row.student.id), ['rank-g8-east']);
    assert.equal(ranked[0].rank, 1);
  });

  test('individual position uses both Grade and Stream', async () => {
    const position = await positionInClass(admin, gradeEightEast);
    assert.deepEqual(position, { rank: 1, totalStudents: 1 });
  });

  test('grade distribution only counts the selected Grade and Stream', async () => {
    const distribution = await gradeDistributionForClass(admin, 'Grade 8 - East');
    assert.equal(distribution.ME, 2);
    assert.equal(distribution.EE, 0);
    assert.equal(distribution.BE, 0);
  });

  test('a Grade-only selector includes all streams in that Grade', async () => {
    const ranked = await rankStudentsInClass(admin, 'Grade 8');
    assert.deepEqual(new Set(ranked.map(row => row.student.id)), new Set(['rank-g8-east', 'rank-g8-west']));
    assert.equal(ranked.length, 2);
  });

  test('legacy numeric Grade/Stream labels still retain the Grade boundary', async () => {
    await dbPut('students', {
      id: 'rank-g8-legacy',
      schoolId: admin.schoolId,
      admNo: 'rank-g8-legacy',
      firstName: 'Legacy',
      lastName: 'Grade Eight',
      grade: 8,
      class: '8 East'
    });
    await dbPut('students', {
      id: 'rank-g7-legacy',
      schoolId: admin.schoolId,
      admNo: 'rank-g7-legacy',
      firstName: 'Legacy',
      lastName: 'Grade Seven',
      grade: 7,
      class: '8 East'
    });
    const ranked = await rankStudentsInClass(admin, '8 East');
    const ids = ranked.map(row => row.student.id);
    assert.ok(ids.includes('rank-g8-legacy'));
    assert.ok(!ids.includes('rank-g7-legacy'));
    assert.ok(!ids.includes('rank-g7-east'));
  });
});
