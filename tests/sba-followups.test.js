import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { seedTestSchool, activateTestSchool } from './helpers/schools.js';
import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import { createStudent, listStudents } from '../www/modules/students.js';
import { createTeacher } from '../www/modules/teachers.js';
import { dbGetAll } from '../www/core/db.js';
import { suggestMapping } from '../www/core/sba/mapping.js';
import { resetTestEnvironment } from './setup.js';
import {
  createAssessment, commitImport, openFollowUp, updateFollowUp, followUpOverview, listFollowUps
} from '../www/modules/sba.js';

const HEADERS = ['KNEC Assessment No', 'Learner Name', 'Score', 'Status', 'Subject', 'Max', 'Strand', 'Remarks'];
const CSV_TEXT = [
  HEADERS.join(','),
  'KN-1,Amina Wanjiku,45,,Mathematics,50,,',
  'KN-2,Brian Otieno,,,Mathematics,,,',
  'KN-3,Cynthia Achieng,0,,Mathematics,50,,'
].join('\n');

const ASSESSMENT_INPUT = {
  title: 'Mathematics Test 2',
  code: 'FU-M2',
  type: 'Test',
  source: 'KNEC portal export',
  academicYear: '2026',
  term: 'Term 2',
  assessmentDate: '2026-05-10',
  classLabel: '8 East',
  subject: 'Mathematics',
  scoringMethod: 'numeric',
  maxScore: 50
};

describe('SBA follow-ups — suggestions, open follow-ups and who may change them', () => {
  let admin, principal, teacher, adminB;
  let amina, brian, cynthia, esther;
  let brianFollowUpId, cynthiaFollowUpId;

  before(async () => {
    await resetTestEnvironment();
    const superAdmin = await bootstrapFirstSuperAdmin({ email: 'super@fu.test', password: 'Sup3rSecret1', name: 'Super' });
    await seedTestSchool({ name: 'Eldoret Primary', adminKey: 'SCH-FU' });
    await seedTestSchool({ name: 'Thika Academy', adminKey: 'SCH-FU-B' });
    await activateTestSchool('SCH-FU');
    admin = await registerUser(superAdmin, { email: 'admin@fu.test', password: 'Passw0rd1', role: 'admin', schoolId: 'SCH-FU', name: 'Admin' });
    adminB = await registerUser(superAdmin, { email: 'adminb@fu.test', password: 'Passw0rd1', role: 'admin', schoolId: 'SCH-FU-B', name: 'Admin B' });
    principal = await registerUser(admin, { email: 'principal@fu.test', password: 'Passw0rd1', role: 'principal', schoolId: 'SCH-FU', name: 'Principal' });
    teacher = await registerUser(admin, { email: 'teacher@fu.test', password: 'Passw0rd1', role: 'teacher', schoolId: 'SCH-FU', name: 'Grace' });
    await createTeacher(admin, { firstName: 'Grace', lastName: 'Njeri', email: 'teacher@fu.test', subjects: ['Mathematics'], classesTaught: ['8 East'] });

    amina = await createStudent(admin, { admNo: 'FU-ADM-1', knecNumber: 'KN-1', firstName: 'Amina', lastName: 'Wanjiku', grade: 8, class: '8 East' });
    brian = await createStudent(admin, { admNo: 'FU-ADM-2', knecNumber: 'KN-2', firstName: 'Brian', lastName: 'Otieno', grade: 8, class: '8 East' });
    cynthia = await createStudent(admin, { admNo: 'FU-ADM-3', knecNumber: 'KN-3', firstName: 'Cynthia', lastName: 'Achieng', grade: 8, class: '8 East' });
    esther = await createStudent(admin, { admNo: 'FU-ADM-4', knecNumber: 'KN-10', firstName: 'Esther', lastName: 'Mutua', grade: 7, class: '7 West' });

    const assessment = await createAssessment(admin, ASSESSMENT_INPUT);
    const file = { name: 'knec-mathematics-t2.csv', size: Buffer.byteLength(CSV_TEXT), type: 'text/csv' };
    await commitImport(admin, {
      assessmentId: assessment.id,
      file,
      text: CSV_TEXT,
      mapping: suggestMapping(HEADERS).mapping,
      manualMatches: {},
      decision: null,
      skipInvalid: false
    });
  });

  test('a learner with an incomplete result is suggested for a follow-up, shown by KNEC number', async () => {
    const overview = await followUpOverview(admin);
    assert.deepEqual(overview.suggestions.map(item => item.knecNumber), ['KN-2']);
    assert.match(overview.suggestions[0].reasons.join(' '), /incomplete/);
  });

  test('a follow-up needs a next step', async () => {
    await assert.rejects(() => openFollowUp(admin, { studentId: brian.id, reasons: [], nextStep: '   ' }), /Next step is required/);
  });

  test('a follow-up records the learner, reasons, next step and due date', async () => {
    const record = await openFollowUp(admin, {
      studentId: brian.id,
      reasons: ['1 incomplete result(s)'],
      nextStep: 'Re-test with the class teacher',
      dueDate: '2026-11-20'
    });
    brianFollowUpId = record.id;
    assert.equal(record.status, 'open');
    assert.equal(record.studentId, brian.id);
    assert.deepEqual(record.reasons, ['1 incomplete result(s)']);
    assert.equal(record.dueDate, '2026-11-20');
    assert.equal(record.closedAt, null);
  });

  test('a learner has only one open follow-up at a time', async () => {
    await assert.rejects(() => openFollowUp(admin, { studentId: brian.id, nextStep: 'Another step' }), /already has an open follow-up/);
  });

  test('a learner with an open follow-up leaves the suggestions and appears in the list', async () => {
    const overview = await followUpOverview(admin);
    assert.deepEqual(overview.suggestions, []);
    assert.equal(overview.followUps.length, 1);
    const [item] = overview.followUps;
    assert.equal(item.knecNumber, 'KN-2');
    assert.equal(item.learnerName, 'Brian Otieno');
    assert.equal(item.status, 'open');
  });

  test('a due date that is not a real date is refused', async () => {
    await assert.rejects(() => openFollowUp(admin, { studentId: esther.id, nextStep: 'Call home', dueDate: '2026-02-30' }), /real date/);
  });

  test('a principal can view follow-ups but cannot open or change them', async () => {
    const overview = await followUpOverview(principal);
    assert.equal(overview.followUps.length, 1);
    await assert.rejects(() => openFollowUp(principal, { studentId: esther.id, nextStep: 'Call home' }), /not permitted to create sba/);
    await assert.rejects(() => updateFollowUp(principal, brianFollowUpId, { status: 'done' }), /not permitted to edit sba/);
  });

  test('a teacher opens follow-ups only for learners in their assigned classes', async () => {
    await assert.rejects(() => openFollowUp(teacher, { studentId: esther.id, nextStep: 'Call home' }), /assigned classes/);
    const record = await openFollowUp(teacher, { studentId: cynthia.id, nextStep: 'Check the remedial plan' });
    cynthiaFollowUpId = record.id;
    assert.equal(record.status, 'open');
  });

  test('a teacher sees only the follow-ups for their class', async () => {
    await openFollowUp(admin, { studentId: esther.id, nextStep: 'Call the parent' });
    const visible = await listFollowUps(teacher);
    assert.deepEqual(visible.map(item => item.knecNumber).sort(), ['KN-2', 'KN-3']);
    const everyone = await listFollowUps(admin);
    assert.equal(everyone.length, 3);
  });

  test('a follow-up can move to in progress and keeps its next step', async () => {
    const updated = await updateFollowUp(admin, cynthiaFollowUpId, { status: 'in_progress' });
    assert.equal(updated.status, 'in_progress');
    assert.equal(updated.nextStep, 'Check the remedial plan');
    assert.equal(updated.closedAt, null);
  });

  test('a status must be open, in progress or done', async () => {
    await assert.rejects(() => updateFollowUp(admin, brianFollowUpId, { status: 'closed' }), /Status must be one of/);
  });

  test('closing a follow-up records when it was closed, and an incomplete result is suggested again', async () => {
    const done = await updateFollowUp(admin, brianFollowUpId, { status: 'done' });
    assert.equal(done.status, 'done');
    assert.ok(done.closedAt);
    const overview = await followUpOverview(admin);
    assert.deepEqual(overview.suggestions.map(item => item.knecNumber), ['KN-2']);
  });

  test('a school admin from another school cannot change a follow-up', async () => {
    await assert.rejects(() => updateFollowUp(adminB, cynthiaFollowUpId, { status: 'done' }), /different school/);
  });

  test('each follow-up change is recorded in the audit trail', async () => {
    const actions = (await dbGetAll('audit_logs')).map(item => item.action);
    assert.ok(actions.includes('sba_follow_up_opened'));
    assert.ok(actions.includes('sba_follow_up_updated'));
  });

  test('the student search still finds learners by KNEC number after these changes', async () => {
    const { results } = await listStudents(admin, { search: 'kn-3' });
    assert.deepEqual(results.map(item => item.knecNumber), ['KN-3']);
  });
});
