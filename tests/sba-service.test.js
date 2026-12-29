import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';

import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import { seedTestSchool, activateTestSchool } from './helpers/schools.js';
import { createStudent, listStudents } from '../www/modules/students.js';
import { createTeacher } from '../www/modules/teachers.js';
import { dbGetAll, dbGetAllForSchool, dbQueryByIndex, dbPut } from '../www/core/db.js';
import { suggestMapping } from '../www/core/sba/mapping.js';
import { analyseImport, parseImportText } from '../www/core/sba/import-engine.js';
import {
  createAssessment, listAssessments, getAssessment, updateAssessment, deleteAssessment,
  listSchoolAssessmentRoster, recordSchoolAssessmentResults,
  markAssessmentReviewed, finalizeAssessment, reopenAssessment,
  previewImport, commitImport, recordCancelledImport, listBatches, getBatch,
  correctResult, listResultRevisions, loadAnalysis, analysisSummaryFor, exportResultsCsv, buildLearnerSlipFor,
  listResultsForAssessment, listMySbaResults, listFinalizedSbaResultsForStudent, batchStatusFor, saveMappingProfile, listMappingProfiles
} from '../www/modules/sba.js';

const HEADERS = ['KNEC Assessment No', 'Learner Name', 'Score', 'Status', 'Subject', 'Max', 'Strand', 'Remarks'];

function fileFor(text, name = 'knec-mathematics-t2.csv') {
  return { name, size: Buffer.byteLength(text), type: 'text/csv' };
}

function sheetOf(rows) {
  return [HEADERS.join(','), ...rows.map(row => row.map(cell => cell ?? '').join(','))].join('\n');
}

function importInput(assessmentId, text, extra = {}) {
  return {
    assessmentId,
    file: fileFor(text),
    text,
    mapping: suggestMapping(HEADERS).mapping,
    manualMatches: {},
    decision: null,
    skipInvalid: false,
    ...extra
  };
}

const CLEAN_ROWS = [
  ['SBA-001', 'Amina Wanjiku', '45', '', 'Mathematics', '50', '', 'Keep it up'],
  ['SBA-002', 'Brian Otieno', '', '', 'Mathematics', '', '', ''],
  ['SBA-003', 'Cynthia Achieng', '0', '', 'Mathematics', '', '', '']
];

const ASSESSMENT_INPUT = {
  title: 'Mathematics Test 2',
  code: 'MATH-T2',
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

describe('modules/sba.js — assessments, permissions and school isolation', () => {
  let superAdmin, admin, principal, teacher, accountant, adminB;
  let assessment;

  before(async () => {
    await resetTestEnvironment();
    superAdmin = await bootstrapFirstSuperAdmin({ email: 'super@sba.test', password: 'Sup3rSecret1', name: 'Super' });
    await seedTestSchool({ name: 'Nairobi Primary', adminKey: 'SCH-SBA-A' });
    await seedTestSchool({ name: 'Mombasa Academy', adminKey: 'SCH-SBA-B' });
    await activateTestSchool('SCH-SBA-A');
    admin = await registerUser(superAdmin, { email: 'admin@sba.test', password: 'Passw0rd1', role: 'admin', schoolId: 'SCH-SBA-A', name: 'Admin A' });
    adminB = await registerUser(superAdmin, { email: 'adminb@sba.test', password: 'Passw0rd1', role: 'admin', schoolId: 'SCH-SBA-B', name: 'Admin B' });
    principal = await registerUser(admin, { email: 'principal@sba.test', password: 'Passw0rd1', role: 'principal', schoolId: 'SCH-SBA-A', name: 'Principal' });
    teacher = await registerUser(admin, { email: 'teacher@sba.test', password: 'Passw0rd1', role: 'teacher', schoolId: 'SCH-SBA-A', name: 'Grace' });
    accountant = await registerUser(admin, { email: 'accounts@sba.test', password: 'Passw0rd1', role: 'accountant', schoolId: 'SCH-SBA-A', name: 'Accounts' });
    await createTeacher(admin, { firstName: 'Grace', lastName: 'Njeri', email: 'teacher@sba.test', subjects: ['Mathematics'], classesTaught: ['8 East'], classTeacherClasses: ['8 East'] });
    await createStudent(admin, { admNo: 'ADM-A-001', knecNumber: 'SBA-001', firstName: 'Amina', lastName: 'Wanjiku', grade: 8, class: '8 East' });
    await createStudent(admin, { admNo: 'ADM-A-002', knecNumber: 'SBA-002', firstName: 'Brian', lastName: 'Otieno', grade: 8, class: '8 East' });
    await createStudent(admin, { admNo: 'ADM-A-003', knecNumber: 'SBA-003', firstName: 'Cynthia', lastName: 'Achieng', grade: 8, class: '8 East' });
    await createStudent(admin, { admNo: 'ADM-A-010', knecNumber: 'SBA-010', firstName: 'Esther', lastName: 'Mutua', grade: 7, class: '7 West' });
    await activateTestSchool('SCH-SBA-B');
    await createStudent(adminB, { admNo: 'ADM-B-001', knecNumber: 'SBB-001', firstName: 'Hassan', lastName: 'Ali', grade: 8, class: '8 East' });
    await activateTestSchool('SCH-SBA-A');
  });

  test('an admin creates an assessment as a draft, scoped to their school', async () => {
    assessment = await createAssessment(admin, ASSESSMENT_INPUT);
    assert.equal(assessment.status, 'draft');
    assert.equal(assessment.schoolId, 'SCH-SBA-A');
    assert.equal(assessment.createdBy, admin.id);
  });


  test('school-recorded assessments use separate provenance and the actual grade/stream register', async () => {
    await activateTestSchool('SCH-SBA-B');
    await createStudent(adminB, { admNo: 'ADM-B-REC-002', knecNumber: 'SBB-002', firstName: 'Irene', lastName: 'Muli', grade: 8, class: '8 East' });
    await createStudent(adminB, { admNo: 'ADM-B-REC-003', knecNumber: 'SBB-003', firstName: 'John', lastName: 'Kamau', grade: 8, class: '8 East' });
    await createStudent(adminB, { admNo: 'ADM-B-REC-004', knecNumber: 'SBB-004', firstName: 'Lydia', lastName: 'Auma', grade: 7, class: '7 West' });
    const schoolAssessment = await createAssessment(adminB, { ...ASSESSMENT_INPUT, title: 'Science practical evidence', code: 'SCH-REC-1', type: 'Practical', source: 'School record', sourceKind: 'school_recorded' });
    assert.equal(schoolAssessment.sourceKind, 'school_recorded');
    const roster = await listSchoolAssessmentRoster(adminB, schoolAssessment.id);
    assert.equal(roster.length, 3);
    assert.ok(roster.every(student => student.classLabel === '8 East'));
    const saved = await recordSchoolAssessmentResults(adminB, schoolAssessment.id, [
      { studentId: roster[0].id, score: '18', remarks: 'Completed practical task' },
      { studentId: roster[1].id, score: '', remarks: 'Not yet assessed' }
    ]);
    assert.equal(saved.saved, 2);
    const rows = await dbQueryByIndex('sba_results', 'assessmentId', schoolAssessment.id);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.sourceKind === 'school_recorded'));
    assert.equal(rows.find(row => row.studentId === roster[0].id).percentage, 36);
    assert.equal(rows.find(row => row.studentId === roster[1].id).state, 'missing');
    assert.equal((await getAssessment(adminB, schoolAssessment.id)).status, 'recorded');
    await activateTestSchool('SCH-SBA-A');
  });

  test('school register matching supports separate grade and stream fields', async () => {
    await activateTestSchool('SCH-SBA-B');
    await createStudent(adminB, { admNo: 'ADM-B-SEPARATE-001', knecNumber: 'SBB-SEPARATE-001', firstName: 'Musa', lastName: 'Kiptoo', grade: 8, class: 'North' });
    const schoolAssessment = await createAssessment(adminB, { ...ASSESSMENT_INPUT, title: 'Grade 8 North project', code: 'SCH-REC-SEPARATE', classLabel: 'Grade 8 - North', source: 'School record', sourceKind: 'school_recorded', type: 'Project' });
    const roster = await listSchoolAssessmentRoster(adminB, schoolAssessment.id);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].firstName, 'Musa');
    await activateTestSchool('SCH-SBA-A');
  });

  test('school-recorded results reject learners outside the selected register and invalid scores', async () => {
    await activateTestSchool('SCH-SBA-B');
    const schoolAssessment = await createAssessment(adminB, { ...ASSESSMENT_INPUT, title: 'English written task', code: 'SCH-REC-2', type: 'Written', source: 'School record', sourceKind: 'school_recorded' });
    const roster = await listSchoolAssessmentRoster(adminB, schoolAssessment.id);
    const outside = (await listStudents(adminB, { pageSize: 500 })).results.find(student => student.grade === 7);
    await assert.rejects(() => recordSchoolAssessmentResults(adminB, schoolAssessment.id, [{ studentId: outside.id, score: '10' }]), /not in this assessment/);
    await assert.rejects(() => recordSchoolAssessmentResults(adminB, schoolAssessment.id, [{ studentId: roster[0].id, score: '51' }]), /between 0 and 50/);
    await activateTestSchool('SCH-SBA-A');
  });

  test('assessment source provenance cannot be changed after results are recorded', async () => {
    await activateTestSchool('SCH-SBA-B');
    const schoolAssessment = await createAssessment(adminB, { ...ASSESSMENT_INPUT, code: 'SOURCE-LOCK-1', source: 'School record', sourceKind: 'school_recorded' });
    const roster = await listSchoolAssessmentRoster(adminB, schoolAssessment.id);
    await recordSchoolAssessmentResults(adminB, schoolAssessment.id, [{ studentId: roster[0].id, score: '12' }]);
    await assert.rejects(() => updateAssessment(adminB, schoolAssessment.id, { ...ASSESSMENT_INPUT, code: 'SOURCE-LOCK-1', source: 'KNEC portal export', sourceKind: 'knec_import' }), /provenance cannot be changed/);
    assert.equal((await getAssessment(adminB, schoolAssessment.id)).sourceKind, 'school_recorded');
    await activateTestSchool('SCH-SBA-A');
  });

  test('an assessment code cannot be reused within the school, in any letter case', async () => {
    await assert.rejects(() => createAssessment(admin, { ...ASSESSMENT_INPUT, code: 'math-t2' }), /already exists/);
  });

  test('the same code may be used by another school', async () => {
    const other = await createAssessment(adminB, { ...ASSESSMENT_INPUT, classLabel: '8 East' });
    assert.equal(other.schoolId, 'SCH-SBA-B');
  });

  test('a score-based assessment needs a maximum score above zero', async () => {
    await assert.rejects(() => createAssessment(admin, { ...ASSESSMENT_INPUT, code: 'BAD-MAX', maxScore: 0 }), /greater than zero/);
  });

  test('a levels-only assessment needs its performance level scale', async () => {
    await assert.rejects(
      () => createAssessment(admin, { ...ASSESSMENT_INPUT, code: 'LVL-ONLY', scoringMethod: 'levels', maxScore: null, performanceLevels: [] }),
      /performance level scale/
    );
  });

  test('a principal can view assessments but cannot create them', async () => {
    assert.equal((await listAssessments(principal)).length, 1);
    await assert.rejects(() => createAssessment(principal, { ...ASSESSMENT_INPUT, code: 'P-1' }), /not permitted to create sba/);
  });

  test('an accountant has no access to SBA results at all', async () => {
    await assert.rejects(() => listAssessments(accountant), /not permitted to view sba/);
  });

  test('a school admin cannot read another school\'s assessment, even by id', async () => {
    await assert.rejects(() => getAssessment(adminB, assessment.id), /different school/);
    await assert.rejects(() => getAssessment(admin, assessment.id, { schoolId: 'SCH-SBA-B' }), /different school/);
  });

  test('a teacher cannot create an assessment for a class they do not teach', async () => {
    await assert.rejects(
      () => createAssessment(teacher, { ...ASSESSMENT_INPUT, code: 'T-WEST', classLabel: '7 West' }),
      /assigned classes and subjects/
    );
  });

  test('a teacher sees and can use only assessments for their assigned class and subject', async () => {
    const visible = await listAssessments(teacher);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].id, assessment.id);
    await assert.rejects(() => createAssessment(teacher, { ...ASSESSMENT_INPUT, code: 'T-ENG', subject: 'English' }), /assigned classes and subjects/);
  });

  test('a draft assessment can be updated, but an unknown field is never stored', async () => {
    const saved = await updateAssessment(admin, assessment.id, { ...ASSESSMENT_INPUT, term: 'Term 3', hacker: '<img src=x>' });
    assert.equal(saved.term, 'Term 3');
    assert.equal(saved.hacker, undefined);
  });
});

describe('modules/sba.js — importing a KNEC export', () => {
  let admin, adminB, principal, teacher, assessment;
  const text = sheetOf(CLEAN_ROWS);

  before(async () => {
    admin = (await dbGetAll('users')).find(user => user.email === 'admin@sba.test');
    adminB = (await dbGetAll('users')).find(user => user.email === 'adminb@sba.test');
    principal = (await dbGetAll('users')).find(user => user.email === 'principal@sba.test');
    teacher = (await dbGetAll('users')).find(user => user.email === 'teacher@sba.test');
    assessment = (await listAssessments(admin)).find(item => item.code === 'MATH-T2');
  });

  test('school-recorded assessments cannot receive official KNEC imports', async () => {
    await activateTestSchool('SCH-SBA-B');
    const schoolAssessment = await createAssessment(adminB, { ...ASSESSMENT_INPUT, code: 'SCHOOL-ONLY-1', source: 'School record', sourceKind: 'school_recorded' });
    await assert.rejects(() => previewImport(adminB, importInput(schoolAssessment.id, text)), /not an official KNEC import/i);
    await activateTestSchool('SCH-SBA-A');
  });

  test('a principal cannot import results', async () => {
    await assert.rejects(() => previewImport(principal, importInput(assessment.id, text)), /not permitted to import sba/);
  });


  test('KNEC imports do not infer official grades from school-configured bands', async () => {
    const parsed = parseImportText(text);
    const students = (await listStudents(admin, { pageSize: 500 })).results;
    const analysis = analyseImport({
      parsed,
      mapping: suggestMapping(HEADERS).mapping,
      assessment: {
        ...assessment,
        sourceKind: 'knec_import',
        performanceLevels: [{ code: 'LOCAL-A', label: 'Local excellent', minPercent: 0 }]
      },
      students
    });
    assert.equal(analysis.rows[0].percentage, 90);
    assert.equal(analysis.rows[0].level, null);
    assert.equal(analysis.rows[0].levelConsistency, 'not_checked');
  });

  test('a preview reports the rows and writes nothing to the results', async () => {
    const preview = await previewImport(admin, importInput(assessment.id, text));
    assert.equal(preview.summary.totalRows, 3);
    assert.equal(preview.summary.validRows, 3);
    assert.equal(preview.plan.willCreate, 3);
    assert.equal((await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).length, 0);
  });

  test('a file in the wrong format is refused before any parsing', async () => {
    await assert.rejects(
      () => previewImport(admin, { ...importInput(assessment.id, text), file: { name: 'results.xlsx', size: 10, type: '' } }),
      /Excel files are not supported yet/
    );
  });

  test('a mapping without an KNEC assessment number is refused with the reason', async () => {
    await assert.rejects(
      () => previewImport(admin, { ...importInput(assessment.id, text), mapping: { ...suggestMapping(HEADERS).mapping, identifier: null } }),
      /KNEC assessment number/
    );
  });

  test('committing creates one result per learner, keeps the source row, and marks the batch committed', async () => {
    const committed = await commitImport(admin, importInput(assessment.id, text));
    assert.equal(committed.status, 'committed');
    assert.equal(committed.counts.created, 3);
    const results = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    assert.equal(results.length, 3);
    const amina = results.find(row => row.knecNumber === 'SBA-001');
    assert.equal(amina.rawScore, 45);
    assert.equal(amina.sourceKind, 'knec_import');
    assert.equal(amina.percentage, 90);
    assert.equal(amina.sourceRow, 2);
    assert.equal(amina.originalKnec.rawScore, 45);
    assert.equal(amina.originalKnec.rawScoreText, '45');
    assert.equal(amina.originalKnec.maxScore, 50);
    assert.equal(amina.originalKnec.sourceRow, 2);
    assert.ok(amina.originalKnec.importedAt);
    assert.equal(amina.batchId, committed.batchId);
    const exportedCsv = await exportResultsCsv(admin, { filters: { assessmentId: assessment.id } });
    assert.match(exportedCsv, /Original KNEC raw score/);
    assert.match(exportedCsv, /SBA-001/);
    assert.match(exportedCsv, /45/);
  });

  test('a missing score is stored as missing and a zero score as assessed zero', async () => {
    const results = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    assert.equal(results.find(row => row.knecNumber === 'SBA-002').state, 'missing');
    assert.equal(results.find(row => row.knecNumber === 'SBA-002').rawScore, null);
    const zero = results.find(row => row.knecNumber === 'SBA-003');
    assert.equal(zero.state, 'assessed');
    assert.equal(zero.rawScore, 0);
  });

  test('the assessment moves from draft to imported and records the batch', async () => {
    const saved = await getAssessment(admin, assessment.id);
    assert.equal(saved.status, 'imported');
    assert.equal(saved.importBatchIds.length, 1);
  });

  test('re-importing the same file creates no duplicates and needs no decision', async () => {
    const before = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).length;
    const again = await commitImport(admin, importInput(assessment.id, text));
    assert.equal(again.counts.unchanged, 3);
    assert.equal(again.counts.created, 0);
    assert.equal(again.status, 'committed');
    assert.equal((await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).length, before);
  });

  test('a changed value is never written silently: the commit needs an explicit decision', async () => {
    const changed = sheetOf([['SBA-001', 'Amina Wanjiku', '44', '', 'Mathematics', '50', '', 'Keep it up'], CLEAN_ROWS[1], CLEAN_ROWS[2]]);
    await assert.rejects(() => commitImport(admin, importInput(assessment.id, changed)), /already exist with different values/);
    const stored = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-001');
    assert.equal(stored.rawScore, 45);
  });

  test('keeping the stored result leaves it unchanged and marks the batch partially rejected', async () => {
    const changed = sheetOf([['SBA-001', 'Amina Wanjiku', '44', '', 'Mathematics', '50', '', ''], CLEAN_ROWS[1], CLEAN_ROWS[2]]);
    const outcome = await commitImport(admin, importInput(assessment.id, changed, { decision: 'retain' }));
    assert.equal(outcome.counts.retained, 1);
    assert.equal(outcome.status, 'partially_rejected');
    const stored = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-001');
    assert.equal(stored.rawScore, 45);
  });

  test('replacing writes the new value on the same record and keeps the previous value in revision history', async () => {
    const changed = sheetOf([['SBA-001', 'Amina Wanjiku', '44', '', 'Mathematics', '50', '', ''], CLEAN_ROWS[1], CLEAN_ROWS[2]]);
    const outcome = await commitImport(admin, importInput(assessment.id, changed, { decision: 'replace' }));
    assert.equal(outcome.counts.replaced, 1);
    const results = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    assert.equal(results.length, 3);
    const amina = results.find(row => row.knecNumber === 'SBA-001');
    assert.equal(amina.rawScore, 44);
    assert.equal(amina.revision, 2);
    const revisions = (await dbGetAllForSchool('sba_result_revisions', 'SCH-SBA-A')).filter(item => item.resultId === amina.id);
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0].previous.rawScore, 45);
    assert.equal(revisions[0].next.rawScore, 44);
  });

  test('invalid rows block the commit until the user confirms skipping them, and the skip is audited', async () => {
    const bad = sheetOf([
      ['SBA-001', 'Amina Wanjiku', '44', '', 'Mathematics', '50', '', ''],
      CLEAN_ROWS[1],
      CLEAN_ROWS[2],
      ['SBA-999', 'Nobody', '10', '', 'Mathematics', '', '', '']
    ]);
    await assert.rejects(() => commitImport(admin, importInput(assessment.id, bad)), /row\(s\) have problems/);
    const outcome = await commitImport(admin, importInput(assessment.id, bad, { skipInvalid: true }));
    assert.equal(outcome.status, 'partially_rejected');
    assert.equal(outcome.counts.skipped, 1);
    const audit = (await dbGetAll('audit_logs')).filter(item => item.action === 'sba_validation_override');
    assert.ok(audit.length >= 1);
  });

  test('a cancelled import is recorded as cancelled and changes no results', async () => {
    const before = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).length;
    const batch = await recordCancelledImport(admin, { assessmentId: assessment.id, file: fileFor(text), summary: { totalRows: 3 } });
    assert.equal(batch.status, 'cancelled');
    assert.equal((await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).length, before);
  });

  test('the batch list shows every batch with its outcome, and the details include the issues', async () => {
    const batches = await listBatches(admin);
    assert.ok(batches.some(item => item.status === 'committed'));
    assert.ok(batches.some(item => item.status === 'cancelled'));
    let found = false;
    for (const batch of batches.filter(item => item.status === 'partially_rejected')) {
      const details = await getBatch(admin, batch.id);
      if (details.issues.some(issue => issue.code === 'unmatched_identifier')) found = true;
    }
    assert.ok(found, 'expected a batch whose details list the unmatched identifier');
  });

  test('a batch status follows the counts: committed, partially rejected, or rejected', () => {
    assert.equal(batchStatusFor({ created: 2, unchanged: 0, replaced: 0, retained: 0, protected: 0, skipped: 0 }), 'committed');
    assert.equal(batchStatusFor({ created: 2, unchanged: 0, replaced: 0, retained: 0, protected: 0, skipped: 1 }), 'partially_rejected');
    assert.equal(batchStatusFor({ created: 0, unchanged: 0, replaced: 0, retained: 0, protected: 0, skipped: 3 }), 'rejected');
  });

  test('a learner in another school\'s class list cannot be reached by an import into this school', async () => {
    const other = sheetOf([['SBB-001', 'Hassan Ali', '20', '', 'Mathematics', '', '', '']]);
    const preview = await previewImport(admin, importInput(assessment.id, other));
    assert.equal(preview.summary.unmatchedRows, 1);
    assert.equal(preview.summary.validRows, 0);
  });

  test('a mapping profile is saved by header names and listed back for the school', async () => {
    await saveMappingProfile(admin, { name: 'KNEC term export', headers: { identifier: 'KNEC Assessment No', rawScore: 'Score' } });
    const profiles = await listMappingProfiles(admin);
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].headers.identifier, 'KNEC Assessment No');
  });

  test('a teacher can import into an assigned class', async () => {
    const preview = await previewImport(teacher, importInput(assessment.id, text));
    assert.equal(preview.summary.validRows, 3);
  });
});

describe('modules/sba.js — review, finalization, corrections', () => {
  let admin, adminB, principal, teacher, assessment;

  before(async () => {
    admin = (await dbGetAll('users')).find(user => user.email === 'admin@sba.test');
    adminB = (await dbGetAll('users')).find(user => user.email === 'adminb@sba.test');
    principal = (await dbGetAll('users')).find(user => user.email === 'principal@sba.test');
    teacher = (await dbGetAll('users')).find(user => user.email === 'teacher@sba.test');
    assessment = (await listAssessments(admin)).find(item => item.code === 'MATH-T2');
  });

  test('finalizing needs the correct password and a reviewed assessment', async () => {
    await assert.rejects(() => finalizeAssessment(admin, assessment.id, 'Passw0rd1'), /is imported, so this step is not available/);
    await markAssessmentReviewed(admin, assessment.id);
    await assert.rejects(() => finalizeAssessment(admin, assessment.id, 'wrong-password'), /Password confirmation failed/);
    assert.equal((await getAssessment(admin, assessment.id)).status, 'reviewed');
  });

  test('a principal cannot finalize, even with the password', async () => {
    await assert.rejects(() => finalizeAssessment(principal, assessment.id, 'Passw0rd1'), /not permitted to finalize sba/);
  });

  test('finalizing locks the assessment and every result is marked finalized', async () => {
    await finalizeAssessment(admin, assessment.id, 'Passw0rd1');
    assert.equal((await getAssessment(admin, assessment.id)).status, 'finalized');
    const results = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    assert.ok(results.every(row => row.reviewState === 'finalized'));
    const learner = (await listStudents(admin, { pageSize: 50 })).results.find(item => item.knecNumber === 'SBA-001');
    const learnerSlip = await buildLearnerSlipFor(admin, { studentId: learner.id, academicYear: assessment.academicYear, term: assessment.term });
    const learnerEntry = learnerSlip.subjects.flatMap(subject => subject.entries).find(item => item.assessmentTitle === assessment.title);
    assert.ok(learnerEntry, 'finalized KNEC result should appear on the learner slip');
    assert.equal(learnerEntry.rawScore, 44);
    assert.equal(learnerEntry.originalKnec.rawScore, 45);
    assert.equal(learnerEntry.originalKnec.rawScoreText, '45');
    assert.equal(learnerEntry.originalKnec.maxScore, 50);
    assert.equal(learnerEntry.originalKnec.sourceRow, 2);
  });

  test('learner-facing SBA slips exclude recorded evidence until both assessment and result are finalized', async () => {
    await activateTestSchool('SCH-SBA-B');
    const learner = await createStudent(adminB, {
      admNo: 'ADM-SBA-FINAL-001', knecNumber: 'SBA-FINAL-001',
      firstName: 'Musa', lastName: 'Kiptoo', grade: 8, class: 'East'
    });
    const schoolAssessment = await createAssessment(adminB, {
      ...ASSESSMENT_INPUT,
      title: 'School-recorded practical evidence',
      code: 'SCHOOL-PRACTICAL-FINAL',
      classLabel: '8 East',
      source: 'School record',
      sourceKind: 'school_recorded',
      type: 'Practical'
    });
    const learnerUser = { id: adminB.id, role: 'student', schoolId: 'SCH-SBA-B', studentId: learner.id };
    try {
      await recordSchoolAssessmentResults(adminB, schoolAssessment.id, [
        { studentId: learner.id, score: '32', remarks: 'Practical evidence recorded by school' }
      ]);
      const pendingSlip = await buildLearnerSlipFor(adminB, {
        studentId: learner.id, academicYear: '2026', term: 'Term 2'
      });
      assert.doesNotMatch(JSON.stringify(pendingSlip), /School-recorded practical evidence/);
      assert.equal((await listMySbaResults(learnerUser, { academicYear: '2026', term: 'Term 2' }))
        .some(row => row.assessmentTitle === 'School-recorded practical evidence'), false);

      const pendingCsv = await exportResultsCsv(adminB, { filters: { assessmentId: schoolAssessment.id } });
      assert.match(pendingCsv, /School-recorded evidence \(not KNEC-issued\)/);
      assert.match(pendingCsv, /School-recorded — pending review/);
      await markAssessmentReviewed(adminB, schoolAssessment.id);
      await finalizeAssessment(adminB, schoolAssessment.id, 'Passw0rd1');
      const finalizedSlip = await buildLearnerSlipFor(adminB, {
        studentId: learner.id, academicYear: '2026', term: 'Term 2'
      });
      const schoolEntry = finalizedSlip.subjects.flatMap(subject => subject.entries)
        .find(item => item.assessmentTitle === 'School-recorded practical evidence');
      assert.ok(schoolEntry);
      assert.equal(schoolEntry.sourceLabel, 'School-recorded evidence (not KNEC-issued)');
      assert.match(finalizedSlip.provenanceNote, /not official KNEC results/);
      const visibleToLearner = await listMySbaResults(learnerUser, { academicYear: '2026', term: 'Term 2' });
      assert.ok(visibleToLearner.some(row => row.assessmentTitle === 'School-recorded practical evidence' && row.sourceKind === 'school_recorded'));
      const finalizedRow = (await dbQueryByIndex('sba_results', 'assessmentId', schoolAssessment.id))[0];
      await dbPut('sba_results', { ...finalizedRow, reviewState: 'reviewed' });
      const rowNotFinalizedSlip = await buildLearnerSlipFor(adminB, {
        studentId: learner.id, academicYear: '2026', term: 'Term 2'
      });
      assert.doesNotMatch(JSON.stringify(rowNotFinalizedSlip), /School-recorded practical evidence/);
      assert.equal((await listMySbaResults(learnerUser, { academicYear: '2026', term: 'Term 2' }))
        .some(row => row.assessmentTitle === 'School-recorded practical evidence'), false);
      await dbPut('sba_results', finalizedRow);
      await reopenAssessment(adminB, schoolAssessment.id, 'Recheck practical evidence', 'Passw0rd1');
      await assert.rejects(
        () => previewImport(adminB, importInput(schoolAssessment.id, sheetOf(CLEAN_ROWS))),
        /not an official KNEC import/
      );
      const reopenedCsv = await exportResultsCsv(adminB, { filters: { assessmentId: schoolAssessment.id } });
      assert.match(reopenedCsv, /School-recorded — pending review/);
      const hiddenAfterReopen = await buildLearnerSlipFor(adminB, {
        studentId: learner.id, academicYear: '2026', term: 'Term 2'
      });
      assert.doesNotMatch(JSON.stringify(hiddenAfterReopen), /School-recorded practical evidence/);
      assert.equal((await listMySbaResults(learnerUser, { academicYear: '2026', term: 'Term 2' }))
        .some(row => row.assessmentTitle === 'School-recorded practical evidence'), false);
      await markAssessmentReviewed(adminB, schoolAssessment.id);
      const schoolRow = (await dbQueryByIndex('sba_results', 'assessmentId', schoolAssessment.id))[0];
      await correctResult(adminB, schoolRow.id, { rawScore: 31 }, 'Corrected after source recheck');
      assert.equal((await getAssessment(adminB, schoolAssessment.id)).status, 'recorded');
      const correctedRows = await dbQueryByIndex('sba_results', 'assessmentId', schoolAssessment.id);
      assert.ok(correctedRows.every(row => row.reviewState === 'recorded'));
      assert.equal(correctedRows[0].sourceKind, 'school_recorded');
      await assert.rejects(() => finalizeAssessment(adminB, schoolAssessment.id, 'Passw0rd1'), /is recorded/);
      await markAssessmentReviewed(adminB, schoolAssessment.id);
      await finalizeAssessment(adminB, schoolAssessment.id, 'Passw0rd1');
      const reFinalizedSlip = await buildLearnerSlipFor(adminB, {
        studentId: learner.id, academicYear: '2026', term: 'Term 2'
      });
      assert.ok(reFinalizedSlip.subjects.flatMap(subject => subject.entries)
        .some(item => item.assessmentTitle === 'School-recorded practical evidence'));
      assert.ok((await listMySbaResults(learnerUser, { academicYear: '2026', term: 'Term 2' }))
        .some(row => row.assessmentTitle === 'School-recorded practical evidence'));
    } finally {
      await activateTestSchool('SCH-SBA-A');
    }
  });

  test('finalized SBA lookup rejects cross-school learners and preserves explicit source kinds', async () => {
    const learner = (await listStudents(admin, { pageSize: 50 })).results.find(item => item.knecNumber === 'SBA-001');
    const otherSchoolAdmin = (await dbGetAll('users')).find(user => user.email === 'adminb@sba.test');
    const otherSchoolLearner = (await listStudents(otherSchoolAdmin, { pageSize: 50 })).results[0];
    await assert.rejects(
      () => listFinalizedSbaResultsForStudent(admin, otherSchoolLearner.id, { schoolId: 'SCH-SBA-A' }),
      /different school|not allowed/
    );
    const results = await listFinalizedSbaResultsForStudent(admin, learner.id, { academicYear: '2026', term: 'Term 3' });
    assert.ok(results.every(row => row.reviewState === 'finalized'));
    assert.ok(results.every(row => row.sourceKind === 'knec_import' || row.sourceKind === 'school_recorded'));
  });

  test('a finalized assessment cannot be imported into, edited, or have its results corrected', async () => {
    const text = sheetOf(CLEAN_ROWS);
    await assert.rejects(() => previewImport(admin, importInput(assessment.id, text)), /finalized/);
    await assert.rejects(() => updateAssessment(admin, assessment.id, { ...ASSESSMENT_INPUT, term: 'Term 9' }), /finalized/);
    const result = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id))[0];
    await assert.rejects(() => correctResult(admin, result.id, { rawScore: 30 }, 'Typing mistake found'), /finalized/);
  });

  test('a finalized result cannot be replaced by an import, even with a replace decision', async () => {
    const changed = sheetOf([['SBA-001', 'Amina Wanjiku', '10', '', 'Mathematics', '50', '', '']]);
    const stored = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-001');
    await assert.rejects(() => commitImport(admin, importInput(assessment.id, changed, { decision: 'replace' })), /finalized/);
    assert.equal((await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.id === stored.id).rawScore, 44);
  });

  test('reopening needs a reason and the password, and returns the assessment to pending review', async () => {
    await assert.rejects(() => reopenAssessment(admin, assessment.id, 'no', 'Passw0rd1'), /at least 5 characters/);
    await assert.rejects(() => reopenAssessment(admin, assessment.id, 'Typing error in source', 'bad'), /Password confirmation failed/);
    const reopened = await reopenAssessment(admin, assessment.id, 'Typing error in source', 'Passw0rd1');
    assert.equal(reopened.status, 'imported');
    const learner = (await listStudents(admin, { pageSize: 50 })).results.find(item => item.knecNumber === 'SBA-001');
    const visible = await listFinalizedSbaResultsForStudent(admin, learner.id, { academicYear: '2026', term: 'Term 2' });
    assert.doesNotMatch(JSON.stringify(visible), /Mathematics Test 2/);
    const preview = await previewImport(admin, importInput(assessment.id, sheetOf(CLEAN_ROWS)));
    assert.equal(preview.assessment.status, 'imported');
  });

  test('a result correction changes the score, recomputes the percentage, and keeps the old value in history', async () => {
    const result = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-001');
    const corrected = await correctResult(admin, result.id, { rawScore: 40 }, 'Re-checked against the marked script');
    assert.equal(corrected.rawScore, 40);
    assert.equal(corrected.percentage, 80);
    assert.equal(corrected.reviewState, 'imported');
    assert.equal(corrected.originalKnec.rawScore, 45);
    assert.equal(corrected.localCorrection.reason, 'Re-checked against the marked script');
    assert.equal(corrected.localCorrection.sourceKind, 'knec_import');
    const history = (await dbGetAllForSchool('sba_result_revisions', 'SCH-SBA-A')).filter(item =>
      item.resultId === result.id && item.action === 'corrected' && item.reason === 'Re-checked against the marked script');
    assert.ok(history.length >= 1);
    const correctionRevision = history.at(-1);
    assert.equal(correctionRevision.previous.rawScore, 44);
    assert.equal(correctionRevision.previous.sourceKind, 'knec_import');
    assert.equal(correctionRevision.previous.sourceRow, 2);
    assert.ok(correctionRevision.previous.batchId);
    assert.equal(correctionRevision.previous.originalKnec.rawScore, 45);
    assert.equal(correctionRevision.previous.originalKnec.maxScore, 50);
    assert.equal(correctionRevision.next.originalKnec.rawScore, 45);
    assert.equal(correctionRevision.next.localCorrection.reason, 'Re-checked against the marked script');
    assert.equal(correctionRevision.reason, 'Re-checked against the marked script');

    const laterOfficialImport = sheetOf([['SBA-001', 'Amina Wanjiku', '42', '', 'Mathematics', '50', '', ''], CLEAN_ROWS[1], CLEAN_ROWS[2]]);
    const replacement = await commitImport(admin, importInput(assessment.id, laterOfficialImport, { decision: 'replace' }));
    assert.equal(replacement.counts.replaced, 1);
    const afterImport = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.id === result.id);
    assert.equal(afterImport.rawScore, 42);
    assert.equal(afterImport.originalKnec.rawScore, 45);
    assert.equal(afterImport.localCorrection, null);
    const importRevision = (await dbGetAllForSchool('sba_result_revisions', 'SCH-SBA-A'))
      .find(item => item.resultId === result.id && item.reason === 'Replaced by import' && item.next?.rawScore === 42);
    assert.equal(importRevision.previous.originalKnec.rawScore, 45);
    assert.equal(importRevision.previous.localCorrection.reason, 'Re-checked against the marked script');
    assert.equal(importRevision.next.originalKnec.rawScore, 45);
    assert.equal(importRevision.next.localCorrection, null);
    const exportedAfterReplacement = await exportResultsCsv(admin, { filters: { assessmentId: assessment.id } });
    assert.match(exportedAfterReplacement, /Original KNEC raw score/);
    assert.match(exportedAfterReplacement, /SBA-001/);
    assert.match(exportedAfterReplacement, /45/);

    const scopedHistory = await listResultRevisions(admin, result.id);
    assert.equal(scopedHistory.length, (await dbGetAllForSchool('sba_result_revisions', 'SCH-SBA-A')).filter(item => item.resultId === result.id).length);
    const teacherHistory = await listResultRevisions(teacher, result.id);
    assert.equal(teacherHistory.length, scopedHistory.length);
    const learner = (await listStudents(admin, { pageSize: 50 })).results.find(item => item.knecNumber === 'SBA-001');
    const studentAccount = { id: 'student-sba-history', role: 'student', schoolId: 'SCH-SBA-A', studentId: learner.id };
    await assert.rejects(() => listResultRevisions(studentAccount, result.id), /cannot view SBA revision history/);
    const accountantUser = (await dbGetAll('users')).find(user => user.email === 'accounts@sba.test');
    await assert.rejects(() => listResultRevisions(accountantUser, result.id), /not permitted to view sba/);
    const teacherProfile = (await dbGetAllForSchool('teachers', 'SCH-SBA-A')).find(item => item.email === teacher.email);
    try {
      await dbPut('teachers', { ...teacherProfile, classTeacherClasses: [] });
      await assert.rejects(() => listResultRevisions(teacher, result.id), /not allowed to view this learner’s result history/);
    } finally {
      await dbPut('teachers', teacherProfile);
    }
    await assert.rejects(() => listResultRevisions(adminB, result.id), /different school/);
    assert.ok((await dbGetAll('audit_logs')).some(item => item.action === 'sba_result_history_viewed' && item.meta?.resultId === result.id));
  });

  test('a correction is refused when the score is above the maximum or the reason is missing', async () => {
    const result = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-002');
    await assert.rejects(() => correctResult(admin, result.id, { state: 'assessed', rawScore: 80 }, 'Looks wrong'), /between 0 and 50/);
    await assert.rejects(() => correctResult(admin, result.id, { state: 'assessed', rawScore: 20 }, ''), /at least 5 characters/);
  });

  test('a correction can record a learner as absent and the average then excludes that learner', async () => {
    const result = (await dbQueryByIndex('sba_results', 'assessmentId', assessment.id)).find(row => row.knecNumber === 'SBA-003');
    await correctResult(admin, result.id, { state: 'absent' }, 'Absent on the day, per attendance register');
    const data = await loadAnalysis(admin, {});
    const summary = analysisSummaryFor(data).overall;
    assert.equal(summary.absent, 1);
    assert.equal(summary.assessed, 1);
    assert.equal(summary.percentStats.n, 1);
  });

  test('a deleted assessment is refused once it has results', async () => {
    await assert.rejects(() => deleteAssessment(admin, assessment.id), /Only a draft/);
  });

  test('the assessment list of the principal and the admin match for the same school', async () => {
    const forAdmin = await listResultsForAssessment(admin, assessment.id);
    const forPrincipal = await listResultsForAssessment(principal, assessment.id);
    assert.equal(forAdmin.length, forPrincipal.length);
  });
});

describe('modules/sba.js — analysis, exports, slips and audit trail', () => {
  let admin, principal, accountant, teacher, students;

  before(async () => {
    admin = (await dbGetAll('users')).find(user => user.email === 'admin@sba.test');
    principal = (await dbGetAll('users')).find(user => user.email === 'principal@sba.test');
    accountant = (await dbGetAll('users')).find(user => user.email === 'accounts@sba.test');
    teacher = (await dbGetAll('users')).find(user => user.email === 'teacher@sba.test');
    students = await dbGetAllForSchool('students', 'SCH-SBA-A');
    const assessment = (await listAssessments(admin)).find(item => item.code === 'MATH-T2');
    if (assessment && assessment.status === 'imported') {
      await markAssessmentReviewed(admin, assessment.id);
      await finalizeAssessment(admin, assessment.id, 'Passw0rd1');
    }
  });

  test('the overview counts a learner with no result as missing, not as zero', async () => {
    const data = await loadAnalysis(admin, { filters: { academicYear: '2026', term: 'Term 3' } });
    const summary = analysisSummaryFor(data).overall;
    assert.equal(summary.expected, 3);
    assert.equal(summary.learnersExpected, 3);
    assert.equal(summary.missing + summary.absent + summary.assessed, 3);
    assert.equal(summary.percentStats.n, summary.assessed);
  });

  test('a class with no learners and an unknown assessment give empty results, not errors', async () => {
    const data = await loadAnalysis(admin, { filters: { classLabel: '9 Nowhere' } });
    assert.equal(data.pairs.length, 0);
    const summary = analysisSummaryFor(data).overall;
    assert.equal(summary.completionRate, null);
  });

  test('the subject and class comparisons are built from the same pairs', async () => {
    const data = await loadAnalysis(admin, {});
    const summary = analysisSummaryFor(data);
    assert.equal(summary.bySubject[0].key, 'Mathematics');
    assert.equal(summary.byClass[0].key, '8 East');
  });

  test('a principal can view analysis and export, and an accountant cannot', async () => {
    const data = await loadAnalysis(principal, {});
    assert.ok(data.rows.length > 0);
    await assert.rejects(() => loadAnalysis(accountant, {}), /not permitted to view sba/);
  });

  test('the CSV export protects spreadsheet formulas written in a remarks field', async () => {
    const result = (await dbQueryByIndex('sba_results', 'assessmentId', (await listAssessments(admin))[0].id))[0];
    result.remarks = '=HYPERLINK("http://evil.example")';
    await dbPut('sba_results', result);
    const csv = await exportResultsCsv(principal, {});
    assert.match(csv, /'=HYPERLINK/);
    assert.doesNotMatch(csv, /,=HYPERLINK/);
  });

  test('a subject teacher without an explicit class-teacher assignment cannot batch download', async () => {
    const profile = (await dbGetAllForSchool('teachers', 'SCH-SBA-A')).find(item => item.email === teacher.email);
    const saved = { ...profile, classTeacherClasses: [] };
    await dbPut('teachers', saved);
    await assert.rejects(() => exportResultsCsv(teacher, {}), /restricted to the class teacher/);
    await dbPut('teachers', profile);
  });

  test('a teacher gets only their assigned class in exports', async () => {
    const csv = await exportResultsCsv(teacher, {});
    assert.doesNotMatch(csv, /SBA-010/);
    assert.match(csv, /SBA-001/);
  });

  test('class-teacher export authorization matches grade and stream when stored separately', async () => {
    const learner = students.find(item => item.knecNumber === 'SBA-001');
    const original = { ...learner };
    await dbPut('students', { ...learner, grade: 8, class: 'East' });
    try {
      const csv = await exportResultsCsv(teacher, {});
      assert.match(csv, /SBA-001/);
      assert.doesNotMatch(csv, /SBA-010/);
    } finally {
      await dbPut('students', original);
    }
  });

  test('an accountant cannot export SBA results', async () => {
    await assert.rejects(() => exportResultsCsv(accountant, {}), /not permitted to view sba/);
  });

  test('a results slip for one learner contains only that learner\'s results and names no one else', async () => {
    const amina = students.find(item => item.knecNumber === 'SBA-001');
    const slip = await buildLearnerSlipFor(admin, { studentId: amina.id, academicYear: '2026', term: 'Term 3' });
    assert.equal(slip.learner.knecNumber, 'SBA-001');
    const serialized = JSON.stringify(slip);
    assert.ok(serialized.includes('Amina Wanjiku'));
    assert.ok(!serialized.includes('Brian Otieno'));
    assert.ok(!serialized.includes('Cynthia Achieng'));
    assert.ok(!serialized.includes('SBA-002'));
    assert.match(slip.reportId, /^SBA-2026-TERM3-SBA-001-/);
  });

  test('a learner with grade and stream stored separately still receives the matching SBA slip rows', async () => {
    const amina = students.find(item => item.knecNumber === 'SBA-001');
    const original = { ...amina };
    await dbPut('students', { ...amina, grade: 8, class: 'East' });
    try {
      const slip = await buildLearnerSlipFor(admin, { studentId: amina.id, academicYear: '2026', term: 'Term 3' });
      assert.equal(slip.learner.knecNumber, 'SBA-001');
      assert.ok(slip.subjects.some(subject => subject.subject === 'Mathematics' && subject.entries.length > 0));
      assert.ok(!JSON.stringify(slip).includes('Brian Otieno'));
    } finally {
      await dbPut('students', original);
    }
  });

  test('a slip does not include guardian contact details', async () => {
    const amina = students.find(item => item.knecNumber === 'SBA-001');
    const slip = await buildLearnerSlipFor(admin, { studentId: amina.id, academicYear: '2026', term: 'Term 3' });
    assert.ok(!JSON.stringify(slip).includes('guardianContact'));
  });

  test('a teacher cannot create a slip for a learner outside their class', async () => {
    const esther = await dbGetAllForSchool('students', 'SCH-SBA-A');
    const outside = esther.find(item => item.knecNumber === 'SBA-010');
    await assert.rejects(() => buildLearnerSlipFor(teacher, { studentId: outside.id, academicYear: '2026', term: 'Term 3' }), /assigned class teacher/);
  });

  test('the audit trail records each sensitive action with its actor and school', async () => {
    const actions = new Set((await dbGetAll('audit_logs')).map(item => item.action));
    for (const action of ['sba_assessment_created', 'sba_import_committed', 'sba_assessment_reviewed', 'sba_assessment_finalized', 'sba_result_corrected', 'sba_bulk_export', 'sba_slip_generated', 'sba_assessment_reopened', 'sba_import_cancelled']) {
      assert.ok(actions.has(action), `expected audit action ${action}`);
    }
  });

  test('a batch list for an accountant is refused', async () => {
    await assert.rejects(() => listBatches(accountant), /not permitted to view sba/);
  });
});

