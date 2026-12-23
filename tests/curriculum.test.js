import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  levelForGrade, subjectsFor, subjectsForStudent,
  LOWER_PRIMARY_SUBJECTS, UPPER_PRIMARY_SUBJECTS, JUNIOR_SCHOOL_SUBJECTS,
  SENIOR_SCHOOL_COMPULSORY, SENIOR_SCHOOL_PATHWAYS
} from '../www/core/curriculum.js';

describe('core/curriculum.js', () => {
  test('levelForGrade maps every grade 1-12 to the right level', () => {
    assert.equal(levelForGrade(1), 'lower_primary');
    assert.equal(levelForGrade(3), 'lower_primary');
    assert.equal(levelForGrade(4), 'upper_primary');
    assert.equal(levelForGrade(6), 'upper_primary');
    assert.equal(levelForGrade(7), 'junior');
    assert.equal(levelForGrade(9), 'junior');
    assert.equal(levelForGrade(10), 'senior');
    assert.equal(levelForGrade(12), 'senior');
  });

  test('levelForGrade rejects grades outside 1-12', () => {
    assert.throws(() => levelForGrade(0));
    assert.throws(() => levelForGrade(13));
  });

  test('Lower Primary has exactly 7 compulsory subjects, no electives', () => {
    assert.equal(LOWER_PRIMARY_SUBJECTS.length, 7);
    assert.deepEqual(subjectsFor('lower_primary').electives, []);
  });

  test('Upper Primary has exactly 8 compulsory subjects, no electives', () => {
    assert.equal(UPPER_PRIMARY_SUBJECTS.length, 8);
    assert.deepEqual(subjectsFor('upper_primary').electives, []);
  });

  test('Junior School has exactly 9 compulsory subjects, no electives', () => {
    assert.equal(JUNIOR_SCHOOL_SUBJECTS.length, 9);
    assert.deepEqual(subjectsFor('junior').electives, []);
  });

  test('Senior School has exactly 4 compulsory subjects and 3 pathways', () => {
    assert.equal(SENIOR_SCHOOL_COMPULSORY.length, 4);
    assert.deepEqual(Object.keys(SENIOR_SCHOOL_PATHWAYS), ['STEM', 'SOCIAL_SCIENCES', 'ARTS_SPORTS_SCIENCE']);
  });

  test('subjectsFor(senior, pathway) returns the WHOLE pathway elective menu (for the enrollment picker)', () => {
    const { electives } = subjectsFor('senior', 'STEM');
    assert.ok(electives.length > 3, 'the enrollment-picker menu should offer more than 3 choices');
    assert.ok(electives.includes('Biology'));
    assert.ok(electives.includes('Computer Studies'));
  });

  test('subjectsForStudent(junior) returns just the 9 compulsory subjects — no choice exists below Senior School', () => {
    const student = { grade: 8, level: 'junior' };
    const subjects = subjectsForStudent(student);
    assert.equal(subjects.length, 9);
    assert.deepEqual(subjects, JUNIOR_SCHOOL_SUBJECTS);
  });

  test('subjectsForStudent(senior) returns ONLY that student\'s 3 chosen electives, not the whole pathway (the bug fixed this round)', () => {
    const john = {
      grade: 10, level: 'senior', pathway: 'STEM',
      electives: ['Biology', 'Chemistry', 'Computer Studies']
    };
    const subjects = subjectsForStudent(john);
    assert.equal(subjects.length, 7);
    assert.ok(subjects.includes('Biology'));
    assert.ok(subjects.includes('Chemistry'));
    assert.ok(subjects.includes('Computer Studies'));
    assert.ok(!subjects.includes('Physics'));
    assert.ok(!subjects.includes('Aviation Technology'));
  });

  test('two Senior students in the same pathway can have completely different subject lists', () => {
    const john = { grade: 10, level: 'senior', pathway: 'STEM', electives: ['Biology', 'Chemistry', 'Computer Studies'] };
    const mary = { grade: 10, level: 'senior', pathway: 'STEM', electives: ['Physics', 'Advanced Mathematics', 'Drawing and Design'] };
    const johnSubjects = subjectsForStudent(john);
    const marySubjects = subjectsForStudent(mary);
    assert.ok(!johnSubjects.includes('Physics'));
    assert.ok(marySubjects.includes('Physics'));
    assert.ok(!marySubjects.includes('Biology'));
  });
});
