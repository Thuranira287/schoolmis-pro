import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../www/core/csv.js';
import { suggestMapping, mappingProblems, profileFromMapping, mappingFromProfile } from '../www/core/sba/mapping.js';
import {
  checkImportFile, parseImportText, analyseImport, classifyAgainstExisting, planWrites,
  buildResult, resultIdFor, validationReportCsv, normalizeIdentifier
} from '../www/core/sba/import-engine.js';

const BANDS = [
  { code: 'BE', label: 'Below Expectation', minPercent: 0 },
  { code: 'AE', label: 'Approaching Expectation', minPercent: 21 },
  { code: 'ME', label: 'Meeting Expectation', minPercent: 41 },
  { code: 'EE', label: 'Exceeding Expectation', minPercent: 75 }
];

const STUDENTS = [
  { id: 'S1', knecNumber: '001', firstName: 'Amina', lastName: 'Wanjiku', class: '8 East' },
  { id: 'S2', knecNumber: '002', firstName: 'Brian', lastName: 'Otieno', class: '8 East' },
  { id: 'S3', knecNumber: '003', firstName: 'Cynthia', lastName: 'Achieng', class: '8 East' },
  { id: 'S4a', knecNumber: '004', firstName: 'David', lastName: 'Kamau', class: '8 East' },
  { id: 'S4b', knecNumber: '004', firstName: 'Dennis', lastName: 'Kiprop', class: '8 East' },
  { id: 'S5', knecNumber: '005', firstName: 'Esther', lastName: 'Mutua', class: '7 West' },
  { id: 'S7', knecNumber: '007', firstName: 'Grace', lastName: 'Njeri', class: '8 East' },
  { id: 'S8', knecNumber: '008', firstName: 'Hassan', lastName: 'Ali', class: '8 East' },
  { id: 'S9', knecNumber: '009', firstName: 'Ivy', lastName: 'Chebet', class: '8 East' },
  { id: 'S10', knecNumber: '010', firstName: 'Joseph', lastName: 'Mwangi', class: '8 East' },
  { id: 'S11', knecNumber: '011', firstName: 'Kevin', lastName: 'Lagat', class: '8 East' },
  { id: 'S12', knecNumber: '012', firstName: 'Lydia', lastName: 'Atieno', class: '8 East' },
  { id: 'S13', knecNumber: '013', firstName: 'Moses', lastName: 'Omondi', class: '8 East' }
];

const ASSESSMENT = {
  id: 'A1', schoolId: 'SCH-1', code: 'MATH-T2', title: 'Mathematics Test 2', subject: 'Mathematics',
  classLabel: '8 East', scoringMethod: 'numeric', maxScore: 50, performanceLevels: [], status: 'imported'
};

const HEADERS = ['KNEC Assessment No', 'Name', 'Score', 'Status', 'Subject', 'Max', 'Strand', 'Remarks'];
const MAPPING = { identifier: 0, learnerName: 1, rawScore: 2, status: 3, subject: 4, maxScore: 5, competency: 6, remarks: 7, performanceLevel: null, assessmentCode: null, classGrade: null, assessmentDate: null };

function sheet(rows, headers = HEADERS) {
  return parseCsv([headers, ...rows].map(row => row.join(',')).join('\n'));
}

function analyse(rows, options = {}) {
  return analyseImport({
    parsed: sheet(rows),
    mapping: options.mapping || MAPPING,
    assessment: options.assessment || ASSESSMENT,
    students: options.students || STUDENTS,
    manualMatches: options.manualMatches || {}
  });
}

function rowAt(analysis, rowNumber) {
  return analysis.rows.find(row => row.rowNumber === rowNumber);
}

function codesOf(row) {
  return row.issues.map(item => item.code);
}

describe('core/sba/import-engine.js — file checks', () => {
  test('rejects Excel, PDF and other non-CSV files with a plain message', () => {
    assert.match(checkImportFile({ name: 'results.xlsx', size: 10 }).join(' '), /Excel files are not supported yet/);
    assert.match(checkImportFile({ name: 'results.xls', size: 10 }).join(' '), /Excel files are not supported/);
    assert.match(checkImportFile({ name: 'results.pdf', size: 10 }).join(' '), /PDF files cannot be imported/);
    assert.match(checkImportFile({ name: 'results.txt', size: 10 }).join(' '), /Choose a \.csv file/);
  });

  test('accepts a CSV file of an allowed type', () => {
    assert.deepEqual(checkImportFile({ name: 'export.csv', size: 500, type: 'text/csv' }), []);
    assert.deepEqual(checkImportFile({ name: 'export.csv', size: 500, type: '' }), []);
  });

  test('rejects an empty file and a file over the size limit', () => {
    assert.match(checkImportFile({ name: 'a.csv', size: 0 }).join(' '), /empty/);
    assert.match(checkImportFile({ name: 'a.csv', size: 3 * 1024 * 1024 }).join(' '), /The limit is 2.0 MB/);
  });

  test('rejects a file whose declared type is not CSV', () => {
    assert.match(checkImportFile({ name: 'a.csv', size: 5, type: 'image/png' }).join(' '), /not a CSV file/);
  });
});

describe('core/sba/import-engine.js — reading the file', () => {
  test('a file with only a header row is refused', () => {
    assert.throws(() => parseImportText('KNEC Assessment No,Score\n'), /no learner rows/);
  });

  test('an empty file is refused', () => {
    assert.throws(() => parseImportText(''), /no header row/);
  });

  test('a file over the row limit is refused with the limit stated', () => {
    const lines = ['KNEC Assessment No,Score', '001,1', '002,2', '003,3'].join('\n');
    assert.throws(() => parseImportText(lines, { maxBytes: 1000, maxRows: 2 }), /has 3 rows\. The limit is 2/);
  });

  test('a file containing NUL bytes is refused as not a text CSV', () => {
    assert.throws(() => parseImportText('KNEC Assessment No\u0000,Score\n001,1\n'), /does not look like a text CSV/);
  });
});

describe('core/sba/import-engine.js — row checks and learner matching', () => {
  test('a clean row matches by KNEC assessment number, is valid, and keeps the raw score text', () => {
    const analysis = analyse([['001', 'Amina Wanjiku', '45', '', 'Mathematics', '50', '', 'Good']]);
    const row = rowAt(analysis, 2);
    assert.equal(row.valid, true);
    assert.equal(row.matchStatus, 'matched');
    assert.equal(row.studentId, 'S1');
    assert.equal(row.rawScoreText, '45');
    assert.equal(row.rawScore, 45);
    assert.equal(row.percentage, 90);
    assert.equal(row.remarks, 'Good');
  });

  test('a blank score is a missing result with a warning, never a zero', () => {
    const row = rowAt(analyse([['002', 'Brian Otieno', '', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.state, 'missing');
    assert.equal(row.rawScore, null);
    assert.equal(row.percentage, null);
    assert.equal(row.valid, true);
    assert.ok(codesOf(row).includes('missing_score'));
  });

  test('a score of zero is an assessed zero', () => {
    const row = rowAt(analyse([['003', 'Cynthia Achieng', '0', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.state, 'assessed');
    assert.equal(row.rawScore, 0);
    assert.equal(row.percentage, 0);
    assert.equal(row.valid, true);
  });

  test('an ambiguous KNEC assessment number blocks the row until a learner is chosen', () => {
    const row = rowAt(analyse([['004', 'David Kamau', '40', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.matchStatus, 'ambiguous');
    assert.equal(row.studentId, null);
    assert.equal(row.valid, false);
    assert.ok(codesOf(row).includes('ambiguous_match'));
  });

  test('a confirmed manual choice resolves an ambiguous identifier for that one learner', () => {
    const analysis = analyse(
      [['004', 'Dennis Kiprop', '40', '', 'Mathematics', '', '', '']],
      { manualMatches: { '004': 'S4b' } }
    );
    const row = rowAt(analysis, 2);
    assert.equal(row.matchStatus, 'manual');
    assert.equal(row.studentId, 'S4b');
    assert.equal(row.valid, true);
  });

  test('a manual choice must be one of the learners that exist in this school', () => {
    const row = rowAt(analyse(
      [['004', 'David Kamau', '40', '', 'Mathematics', '', '', '']],
      { manualMatches: { '004': 'SOMEONE-ELSE' } }
    ), 2);
    assert.equal(row.matchStatus, 'ambiguous');
    assert.equal(row.valid, false);
  });

  test('an identifier that matches nobody is unmatched and blocked, never created', () => {
    const row = rowAt(analyse([['099', 'Unknown Learner', '20', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.matchStatus, 'unmatched');
    assert.equal(row.resultKey, null);
    assert.ok(codesOf(row).includes('unmatched_identifier'));
  });

  test('an identifier is matched after normalizing spaces and letter case, without changing the original', () => {
    const analysis = analyse([['  a-001 ', 'Amina', '45', '', 'Mathematics', '', '', '']], {
      students: [{ id: 'S1', knecNumber: 'A-001', firstName: 'Amina', lastName: 'Wanjiku', class: '8 East' }]
    });
    const row = rowAt(analysis, 2);
    assert.equal(row.matchStatus, 'matched');
    assert.equal(row.identifier, 'a-001');
    assert.equal(normalizeIdentifier('  a-001 '), 'A-001');
  });

  test('a learner outside the assessment class is blocked', () => {
    const row = rowAt(analyse([['005', 'Esther Mutua', '30', '', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('outside_class'));
    assert.equal(row.valid, false);
  });

  test('a name that differs from the register is a warning, and no record is merged by name', () => {
    const row = rowAt(analyse([['007', 'Someone Else', '30', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.matchStatus, 'matched');
    assert.equal(row.studentId, 'S7');
    assert.ok(codesOf(row).includes('name_mismatch'));
    assert.equal(row.valid, true);
  });

  test('a reversed name (surname first) is accepted without a warning', () => {
    const row = rowAt(analyse([['007', 'Njeri Grace', '30', '', 'Mathematics', '', '', '']]), 2);
    assert.ok(!codesOf(row).includes('name_mismatch'));
  });

  test('a score above the maximum is out of range and blocked', () => {
    const row = rowAt(analyse([['008', 'Hassan Ali', '51', '', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('out_of_range'));
    assert.equal(row.valid, false);
  });

  test('a negative score is out of range and blocked', () => {
    const row = rowAt(analyse([['008', 'Hassan Ali', '-3', '', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('out_of_range'));
  });

  test('a score that is not a number is blocked as invalid, not zeroed', () => {
    const row = rowAt(analyse([['008', 'Hassan Ali', 'abc', '', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('invalid_number'));
    assert.equal(row.valid, false);
  });

  test('an absence code written into the score column is read as absent', () => {
    const row = rowAt(analyse([['009', 'Ivy Chebet', 'AB', '', 'Mathematics', '', '', '']]), 2);
    assert.equal(row.state, 'absent');
    assert.equal(row.rawScore, null);
    assert.equal(row.valid, true);
  });

  test('a score together with an absence status is a conflict and blocked', () => {
    const row = rowAt(analyse([['010', 'Joseph Mwangi', '40', 'Absent', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('conflicting_status'));
    assert.equal(row.valid, false);
  });

  test('an unknown status is blocked as unsupported', () => {
    const row = rowAt(analyse([['011', 'Kevin Lagat', '', 'Maybe', 'Mathematics', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('unsupported_status'));
    assert.equal(row.valid, false);
  });

  test('a maximum score that differs from the assessment is a metadata mismatch', () => {
    const row = rowAt(analyse([['012', 'Lydia Atieno', '40', '', 'Mathematics', '100', '', '']]), 2);
    assert.ok(codesOf(row).includes('metadata_mismatch'));
    assert.equal(row.valid, false);
  });

  test('a subject that differs from the assessment is a metadata mismatch', () => {
    const row = rowAt(analyse([['013', 'Moses Omondi', '40', '', 'English', '', '', '']]), 2);
    assert.ok(codesOf(row).includes('metadata_mismatch'));
    assert.equal(row.valid, false);
  });

  test('a row with the wrong number of columns is blocked and kept in the report', () => {
    const text = 'KNEC Assessment No,Name,Score\n001,Amina\n';
    const analysis = analyseImport({
      parsed: parseCsv(text),
      mapping: { identifier: 0, learnerName: 1, rawScore: 2, status: null, subject: null, maxScore: null, competency: null, remarks: null, performanceLevel: null, assessmentCode: null, classGrade: null, assessmentDate: null },
      assessment: ASSESSMENT,
      students: STUDENTS
    });
    assert.equal(analysis.rows.length, 1);
    assert.ok(codesOf(analysis.rows[0]).includes('malformed_row'));
    assert.equal(analysis.rows[0].valid, false);
  });

  test('every copy of a duplicated KNEC assessment number is blocked, not just the second', () => {
    const analysis = analyse([
      ['001', 'Amina Wanjiku', '45', '', 'Mathematics', '', '', ''],
      ['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', '']
    ]);
    assert.equal(analysis.rows[0].valid, false);
    assert.equal(analysis.rows[1].valid, false);
    assert.equal(analysis.summary.duplicateRows, 2);
  });

  test('the same learner can have one result per competency without being a duplicate', () => {
    const analysis = analyse([
      ['001', 'Amina Wanjiku', '', '', 'Mathematics', '', 'Number', ''],
      ['001', 'Amina Wanjiku', '', '', 'Mathematics', '', 'Measurement', '']
    ]);
    assert.equal(analysis.summary.duplicateRows, 0);
    assert.notEqual(analysis.rows[0].resultKey, analysis.rows[1].resultKey);
  });

  test('the summary counts add up and blank lines are reported, not silently dropped', () => {
    const parsed = parseCsv([HEADERS,
      ['001', 'Amina Wanjiku', '45', '', 'Mathematics', '', '', ''],
      ['', '', '', '', '', '', '', ''],
      ['099', 'Unknown', '20', '', 'Mathematics', '', '', '']
    ].map(row => row.join(',')).join('\n'));
    const analysis = analyseImport({ parsed, mapping: MAPPING, assessment: ASSESSMENT, students: STUDENTS });
    assert.equal(analysis.summary.totalRows, 2);
    assert.equal(analysis.summary.blankRows, 1);
    assert.equal(analysis.summary.validRows, 1);
    assert.equal(analysis.summary.invalidRows, 1);
    assert.equal(analysis.summary.unmatchedRows, 1);
    assert.equal(analysis.summary.matchedRows, 1);
  });

  test('a mapping without an identifier column cannot be analysed', () => {
    assert.throws(() => analyseImport({
      parsed: sheet([]),
      mapping: { ...MAPPING, identifier: null },
      assessment: ASSESSMENT,
      students: STUDENTS
    }), /KNEC assessment number/);
  });
});

describe('core/sba/import-engine.js — mixed and performance-level assessments', () => {
  const LEVEL_ASSESSMENT = { ...ASSESSMENT, scoringMethod: 'mixed', maxScore: 40, performanceLevels: BANDS };
  const LEVEL_HEADERS = ['KNEC Assessment No', 'Score', 'Performance Level'];
  const LEVEL_MAPPING = { identifier: 0, rawScore: 1, performanceLevel: 2, learnerName: null, classGrade: null, subject: null, assessmentCode: null, maxScore: null, competency: null, assessmentDate: null, status: null, remarks: null };

  test('a level from the file that is not in the school table is blocked', () => {
    const analysis = analyseImport({
      parsed: sheet([['001', '10', 'Outstanding']], LEVEL_HEADERS),
      mapping: LEVEL_MAPPING,
      assessment: LEVEL_ASSESSMENT,
      students: STUDENTS
    });
    assert.ok(codesOf(analysis.rows[0]).includes('unsupported_level'));
    assert.equal(analysis.rows[0].valid, false);
  });

  test('a level that contradicts the score band is a warning and the file level is kept', () => {
    const analysis = analyseImport({
      parsed: sheet([['001', '30', 'BE']], LEVEL_HEADERS),
      mapping: LEVEL_MAPPING,
      assessment: LEVEL_ASSESSMENT,
      students: STUDENTS
    });
    const row = analysis.rows[0];
    assert.equal(row.valid, true);
    assert.equal(row.levelConsistency, 'mismatch');
    assert.equal(row.level.provenance, 'imported');
    assert.equal(row.level.code, 'BE');
    assert.ok(codesOf(row).includes('level_mismatch'));
  });

  test('a levels-only assessment takes the level as the result, with no percentage', () => {
    const levelsOnly = { ...ASSESSMENT, scoringMethod: 'levels', maxScore: null, performanceLevels: BANDS };
    const analysis = analyseImport({
      parsed: sheet([['001', '', 'Meeting Expectation']], LEVEL_HEADERS),
      mapping: LEVEL_MAPPING,
      assessment: levelsOnly,
      students: STUDENTS
    });
    const row = analysis.rows[0];
    assert.equal(row.state, 'assessed');
    assert.equal(row.percentage, null);
    assert.equal(row.level.code, 'ME');
    assert.equal(row.valid, true);
  });

  test('a levels-only row with no level is recorded as missing with a warning', () => {
    const levelsOnly = { ...ASSESSMENT, scoringMethod: 'levels', maxScore: null, performanceLevels: BANDS };
    const analysis = analyseImport({
      parsed: sheet([['001', '', '']], LEVEL_HEADERS),
      mapping: LEVEL_MAPPING,
      assessment: levelsOnly,
      students: STUDENTS
    });
    assert.equal(analysis.rows[0].state, 'missing');
    assert.equal(analysis.rows[0].valid, true);
  });
});

describe('core/sba/import-engine.js — comparing with stored results and planning writes', () => {
  const GOOD_ROWS = [
    ['001', 'Amina Wanjiku', '45', '', 'Mathematics', '', '', ''],
    ['002', 'Brian Otieno', '', '', 'Mathematics', '', '', ''],
    ['003', 'Cynthia Achieng', '0', '', 'Mathematics', '', '', '']
  ];
  const NOW = '2026-10-25T10:00:00.000Z';

  function firstImport() {
    const analysis = classifyAgainstExisting(analyse(GOOD_ROWS), [], ASSESSMENT);
    return planWrites(analysis, { batchId: 'B1', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
  }

  test('a first import creates one result per valid learner and writes nothing else', () => {
    const plan = firstImport();
    assert.equal(plan.counts.created, 3);
    assert.equal(plan.writes.length, 3);
    assert.equal(plan.revisions.length, 0);
    assert.equal(plan.writes[0].id, resultIdFor('A1', 'S1', '_overall'));
  });

  test('a missing score is stored as missing, a zero as assessed zero, and they are not the same', () => {
    const plan = firstImport();
    const byStudent = Object.fromEntries(plan.writes.map(record => [record.studentId, record]));
    assert.equal(byStudent.S2.state, 'missing');
    assert.equal(byStudent.S2.rawScore, null);
    assert.equal(byStudent.S3.state, 'assessed');
    assert.equal(byStudent.S3.rawScore, 0);
  });

  test('re-importing the same file creates nothing and needs no decision', () => {
    const stored = firstImport().writes;
    const analysis = classifyAgainstExisting(analyse(GOOD_ROWS), stored, ASSESSMENT);
    assert.equal(analysis.plan.unchanged, 3);
    assert.equal(analysis.plan.conflicts, 0);
    const plan = planWrites(analysis, { batchId: 'B2', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.counts.unchanged, 3);
  });

  test('a changed value for an unreviewed result is a conflict that needs an explicit decision', () => {
    const stored = firstImport().writes;
    const changed = [['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', ''], ...GOOD_ROWS.slice(1)];
    const analysis = classifyAgainstExisting(analyse(changed), stored, ASSESSMENT);
    assert.equal(analysis.plan.conflicts, 1);
    assert.throws(() => planWrites(analysis, { batchId: 'B2', actorId: 'U1', now: NOW, assessment: ASSESSMENT }), /already exist with different values/);
  });

  test('keeping the stored result writes nothing for the conflict', () => {
    const stored = firstImport().writes;
    const changed = [['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', ''], ...GOOD_ROWS.slice(1)];
    const analysis = classifyAgainstExisting(analyse(changed), stored, ASSESSMENT);
    const plan = planWrites(analysis, { decision: 'retain', batchId: 'B2', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.counts.retained, 1);
  });

  test('replacing an unreviewed result keeps the same identity and records the previous value', () => {
    const stored = firstImport().writes;
    const changed = [['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', ''], ...GOOD_ROWS.slice(1)];
    const analysis = classifyAgainstExisting(analyse(changed), stored, ASSESSMENT);
    const plan = planWrites(analysis, { decision: 'replace', batchId: 'B2', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
    assert.equal(plan.counts.replaced, 1);
    assert.equal(plan.writes.length, 1);
    assert.equal(plan.writes[0].id, resultIdFor('A1', 'S1', '_overall'));
    assert.equal(plan.writes[0].rawScore, 44);
    assert.equal(plan.writes[0].revision, 2);
    assert.equal(plan.revisions.length, 1);
    assert.equal(plan.revisions[0].previous.rawScore, 45);
    assert.equal(plan.revisions[0].next.rawScore, 44);
    assert.equal(plan.revisions[0].actorId, 'U1');
  });

  test('a reviewed result is protected: a replace decision does not overwrite it', () => {
    const stored = firstImport().writes.map(record => ({ ...record, reviewState: 'reviewed' }));
    const changed = [['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', ''], ...GOOD_ROWS.slice(1)];
    const analysis = classifyAgainstExisting(analyse(changed), stored, ASSESSMENT);
    assert.equal(analysis.plan.protected, 1);
    assert.equal(analysis.plan.conflicts, 0);
    const plan = planWrites(analysis, { decision: 'replace', batchId: 'B2', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.counts.protected, 1);
  });

  test('every result in a finalized assessment is protected', () => {
    const stored = firstImport().writes;
    const finalized = { ...ASSESSMENT, status: 'finalized' };
    const changed = [['001', 'Amina Wanjiku', '44', '', 'Mathematics', '', '', ''], ...GOOD_ROWS.slice(1)];
    const analysis = classifyAgainstExisting(analyse(changed), stored, finalized);
    const plan = planWrites(analysis, { decision: 'replace', batchId: 'B2', actorId: 'U1', now: NOW, assessment: finalized });
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.counts.protected, 1);
  });

  test('a missing result changed to an assessed zero is a conflict, not unchanged', () => {
    const stored = firstImport().writes;
    const changed = [GOOD_ROWS[0], ['002', 'Brian Otieno', '0', '', 'Mathematics', '', '', ''], GOOD_ROWS[2]];
    const analysis = classifyAgainstExisting(analyse(changed), stored, ASSESSMENT);
    assert.equal(analysis.plan.conflicts, 1);
  });

  test('invalid rows are never planned for writing', () => {
    const rows = [
      ['001', 'Amina Wanjiku', '45', '', 'Mathematics', '', '', ''],
      ['099', 'Unknown', '20', '', 'Mathematics', '', '', '']
    ];
    const analysis = classifyAgainstExisting(analyse(rows), [], ASSESSMENT);
    const plan = planWrites(analysis, { batchId: 'B3', actorId: 'U1', now: NOW, assessment: ASSESSMENT });
    assert.equal(plan.writes.length, 1);
    assert.equal(plan.counts.skipped, 1);
    assert.equal(plan.writes[0].studentId, 'S1');
  });

  test('a built result carries the raw text, the normalized value and the source row', () => {
    const analysis = classifyAgainstExisting(analyse([GOOD_ROWS[0]]), [], ASSESSMENT);
    const record = buildResult(analysis.rows[0], ASSESSMENT, { batchId: 'B1', now: NOW, revision: 1 });
    assert.equal(record.rawScoreText, '45');
    assert.equal(record.rawScore, 45);
    assert.equal(record.percentage, 90);
    assert.equal(record.sourceRow, 2);
    assert.equal(record.batchId, 'B1');
    assert.equal(record.reviewState, 'imported');
    assert.equal(record.schoolId, 'SCH-1');
  });

  test('a validation report lists each problem with its source row and a fix', () => {
    const analysis = analyse([['099', 'Unknown', '20', '', 'Mathematics', '', '', '']]);
    const csv = validationReportCsv(analysis.issues);
    assert.match(csv, /^Source row,Severity,Problem,Column,How to fix it\r\n2,blocking,unmatched_identifier,identifier,/);
  });
});

describe('core/sba/mapping.js — column mapping', () => {
  test('suggests the usual KNEC-style headers without mapping one column twice', () => {
    const { mapping } = suggestMapping(['KNEC No', 'Learner Name', 'Learning Area', 'Score', 'Out of', 'Competency', 'Remarks']);
    assert.equal(mapping.identifier, 0);
    assert.equal(mapping.learnerName, 1);
    assert.equal(mapping.subject, 2);
    assert.equal(mapping.rawScore, 3);
    assert.equal(mapping.maxScore, 4);
    assert.equal(mapping.competency, 5);
    assert.equal(mapping.remarks, 6);
    const used = Object.values(mapping).filter(value => value !== null);
    assert.equal(new Set(used).size, used.length);
  });

  test('leaves unknown headers unmapped so the user decides', () => {
    const { mapping } = suggestMapping(['Column X', 'Mystery']);
    assert.equal(mapping.identifier, null);
    assert.equal(mapping.rawScore, null);
  });

  test('reports a missing identifier and a missing result column as problems', () => {
    const problems = mappingProblems({ identifier: null });
    assert.match(problems.join(' '), /KNEC assessment number/);
    assert.match(problems.join(' '), /raw score, performance level, or status/);
  });

  test('reports a column that is assigned to two fields', () => {
    const problems = mappingProblems({ identifier: 0, rawScore: 0 });
    assert.match(problems.join(' '), /same column is mapped to both/);
  });

  test('a saved profile follows header names when the columns are reordered', () => {
    const original = ['KNEC No', 'Name', 'Score'];
    const { mapping } = suggestMapping(original);
    const profile = profileFromMapping({ ...mapping, status: null }, original);
    const reordered = ['Score', 'KNEC No', 'Name'];
    const restored = mappingFromProfile(profile, reordered);
    assert.equal(restored.mapping.identifier, 1);
    assert.equal(restored.mapping.rawScore, 0);
    assert.deepEqual(restored.missingHeaders, []);
  });

  test('a saved profile reports headers that are no longer in the file', () => {
    const profile = { headers: { identifier: 'KNEC No', rawScore: 'Old Score' } };
    const restored = mappingFromProfile(profile, ['KNEC No', 'Score']);
    assert.equal(restored.mapping.rawScore, null);
    assert.deepEqual(restored.missingHeaders, ['Old Score']);
  });
});
