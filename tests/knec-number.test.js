import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import { seedTestSchool, activateTestSchool } from './helpers/schools.js';
import { createStudent, updateStudent, listStudents } from '../www/modules/students.js';
import { normalizeKnecNumber, knecNumberProblem } from '../www/core/learner-id.js';
import { parseImportText, analyseImport } from '../www/core/sba/import-engine.js';
import { suggestMapping } from '../www/core/sba/mapping.js';
import { resetTestEnvironment } from './setup.js';

describe('KNEC assessment number — learner identity', () => {
  let admin, amina;

  before(async () => {
    await resetTestEnvironment();

    const superAdmin = await bootstrapFirstSuperAdmin({
      email: 'super@knec.test',
      password: 'Sup3rSecret1',
      name: 'Super'
    });

    await seedTestSchool({
      name: 'Kisumu Academy',
      adminKey: 'SCH-KNEC'
    });

    await activateTestSchool('SCH-KNEC');

    admin = await registerUser(superAdmin, {
      email: 'admin@knec.test',
      password: 'Passw0rd1',
      role: 'admin',
      schoolId: 'SCH-KNEC',
      name: 'Admin'
    });
  });

  test('a KNEC number is kept in one form, with no spaces and in capitals', () => {
    assert.equal(normalizeKnecNumber(' kn 001-a/2 '), 'KN001-A/2');
  });

  test('a KNEC number uses letters, digits, hyphens and slashes only, up to 30 characters', () => {
    assert.equal(knecNumberProblem('KN001'), null);
    assert.equal(knecNumberProblem(''), null);
    assert.match(knecNumberProblem('KN#001'), /only letters, digits/);
    assert.match(knecNumberProblem('A'.repeat(31)), /up to 30 characters/);
  });

  test('a learner is saved with a normalized KNEC number', async () => {
    amina = await createStudent(admin, { admNo: 'KN-ADM-1', knecNumber: ' kn 001 ', firstName: 'Amina', lastName: 'Wanjiku', grade: 8, class: '8 East' });
    assert.equal(amina.knecNumber, 'KN001');
  });

  test('two learners can never share a KNEC number', async () => {
    await assert.rejects(
      () => createStudent(admin, { admNo: 'KN-ADM-2', knecNumber: 'kn001', firstName: 'Brian', lastName: 'Otieno', grade: 8, class: '8 East' }),
      /Another learner already has this KNEC assessment number/
    );
  });

  test('a learner keeps their own KNEC number when they are edited', async () => {
    const saved = await updateStudent(admin, amina.id, { firstName: 'Amina', knecNumber: 'KN001' });
    assert.equal(saved.knecNumber, 'KN001');
  });

  test('a KNEC number held by another learner is refused on edit', async () => {
    const brian = await createStudent(admin, { admNo: 'KN-ADM-3', knecNumber: 'KN002', firstName: 'Brian', lastName: 'Otieno', grade: 8, class: '8 East' });
    await assert.rejects(() => updateStudent(admin, brian.id, { knecNumber: 'KN001' }), /Another learner already has/);
  });

  test('a learner may have no KNEC number yet, and the number can be cleared', async () => {
    const cynthia = await createStudent(admin, { admNo: 'KN-ADM-4', firstName: 'Cynthia', lastName: 'Achieng', grade: 8, class: '8 East' });
    assert.equal(cynthia.knecNumber, null);
    const cleared = await updateStudent(admin, amina.id, { knecNumber: '' });
    assert.equal(cleared.knecNumber, null);
    await updateStudent(admin, amina.id, { knecNumber: 'KN001' });
  });

  test('a learner can be found in the student search by the KNEC number', async () => {
    const { results } = await listStudents(admin, { search: 'kn001' });
    assert.deepEqual(results.map(item => item.knecNumber), ['KN001']);
  });

  test('a result row is matched by KNEC number and never by admission number', () => {
    const students = [{ id: 'S1', admNo: '100', knecNumber: 'KN001', firstName: 'Amina', lastName: 'Wanjiku', class: '8 East' }];
    const assessment = { id: 'A1', schoolId: 'SCH-KNEC', title: 'Mathematics Test', code: 'MAT-1', subject: 'Mathematics', classLabel: '8 East', scoringMethod: 'numeric', maxScore: 50, performanceLevels: [] };
    const parsed = parseImportText('KNEC Assessment No,Score\n100,40\nKN001,40\n');
    const { rows } = analyseImport({ parsed, mapping: suggestMapping(parsed.headers).mapping, assessment, students });
    assert.equal(rows[0].matchStatus, 'unmatched');
    assert.equal(rows[0].valid, false);
    assert.equal(rows[1].matchStatus, 'matched');
    assert.equal(rows[1].studentId, 'S1');
    assert.equal(rows[1].knecNumber, 'KN001');
  });
});
