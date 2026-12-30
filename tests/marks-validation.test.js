import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut, dbGetAll } from '../www/core/db.js';
import { recordMark, updateMark, getMarksForStudent } from '../www/modules/marks.js';

describe('Marks validation, duplicate prevention and editing', () => {
  const admin = { id: 'marks-admin', role: 'admin', schoolId: 'SCH-MARKS-VALIDATION' };
  let learner;

  before(async () => {
    await resetTestEnvironment();
    learner = await dbPut('students', {
      id: 'marks-learner-1',
      schoolId: admin.schoolId,
      admNo: 'M-001',
      firstName: 'Miriam',
      lastName: 'Learner',
      grade: 8,
      class: 'East'
    });
  });

  test('accepts valid boundary scores 0 and 100 and calculates grades', async () => {
    const zero = await recordMark(admin, {
      studentId: learner.id, subject: 'Mathematics', score: 0, term: 'Term 1'
    });
    const full = await recordMark(admin, {
      studentId: learner.id, subject: 'English', score: 100, term: 'Term 1'
    });
    assert.equal(zero.grade, 'BE');
    assert.equal(full.grade, 'EE');
  });

  test('rejects scores below zero, above 100, non-integers and non-numeric values', async () => {
    for (const score of [-1, 101, 45.5, Number.NaN, Number.POSITIVE_INFINITY, null, '']) {
      await assert.rejects(
        () => recordMark(admin, {
          studentId: learner.id, subject: 'Integrated Science', score, term: 'Term 2'
        }),
        /whole number between 0 and 100/
      );
    }
  });

  test('rejects blank subjects and blank terms', async () => {
    await assert.rejects(
      () => recordMark(admin, {
        studentId: learner.id, subject: ' ', score: 55, term: 'Term 2'
      }),
      /Select a subject/
    );
    await assert.rejects(
      () => recordMark(admin, {
        studentId: learner.id, subject: 'Integrated Science', score: 55, term: '   '
      }),
      /valid term/
    );
  });

  test('prevents duplicate learner/subject/term marks across aliases and spacing', async () => {
    await recordMark(admin, {
      studentId: learner.id, subject: 'Int Sci', score: 65, term: ' Term 2 '
    });
    await assert.rejects(
      () => recordMark(admin, {
        studentId: learner.id, subject: 'Integrated Science', score: 70, term: 'term   2'
      }),
      /already exists/
    );
  });

  test('edits an existing mark and recalculates its grade', async () => {
    const mark = await recordMark(admin, {
      studentId: learner.id, subject: 'Social Studies', score: 60, term: 'Term 3'
    });
    const updated = await updateMark(admin, mark.id, {
      score: 82, term: 'Term 3 Revised', remarks: 'Reviewed'
    });
    assert.equal(updated.score, 82);
    assert.equal(updated.grade, 'EE');
    assert.equal(updated.term, 'Term 3 Revised');
    assert.equal(updated.remarks, 'Reviewed');
  });

  test('rejects an edit that would create a duplicate subject and term', async () => {
    const first = await recordMark(admin, {
      studentId: learner.id, subject: 'Agriculture and Nutrition', score: 60, term: 'Term 4'
    });
    const second = await recordMark(admin, {
      studentId: learner.id, subject: 'Creative Arts and Sports', score: 70, term: 'Term 4'
    });
    await assert.rejects(
      () => updateMark(admin, second.id, { subject: 'Agriculture and Nutrition' }),
      /Another mark already exists/
    );
    const rows = await getMarksForStudent(admin, learner.id);
    assert.ok(rows.some(row => row.id === first.id));
    assert.ok(rows.some(row => row.id === second.id && row.subject === 'Creative Arts and Sports'));
  });

  test('rejects invalid score changes and unsupported fields without changing the saved mark', async () => {
    const mark = await recordMark(admin, {
      studentId: learner.id, subject: 'Pre-Technical Studies', score: 40, term: 'Term 5'
    });
    await assert.rejects(
      () => updateMark(admin, mark.id, { score: 101 }),
      /whole number between 0 and 100/
    );
    await assert.rejects(
      () => updateMark(admin, mark.id, { schoolId: 'SCH-OTHER' }),
      /Unsupported mark field/
    );
    const rows = await getMarksForStudent(admin, learner.id);
    const unchanged = rows.find(row => row.id === mark.id);
    assert.equal(unchanged.score, 40);
    assert.equal(unchanged.schoolId, admin.schoolId);
  });

  test('rejects a mark when the learner belongs to another school', async () => {
    await assert.rejects(
      () => recordMark(admin, {
        studentId: 'foreign-learner',
        subject: 'Mathematics',
        score: 50,
        term: 'Term 1'
      }),
      /Student not found/
    );
    await dbPut('students', {
      id: 'foreign-learner',
      schoolId: 'SCH-OTHER',
      firstName: 'Foreign',
      lastName: 'Learner',
      grade: 8,
      class: 'West'
    });
    await assert.rejects(
      () => recordMark(admin, {
        studentId: 'foreign-learner',
        subject: 'Mathematics',
        score: 50,
        term: 'Term 1'
      }),
      /different school/
    );
  });

  test('the mark store contains only the intended test marks', async () => {
    const marks = await dbGetAll('marks');
    assert.ok(marks.length >= 5);
    assert.ok(marks.every(mark => mark.schoolId === admin.schoolId));
  });
});
