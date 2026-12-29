import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  statsOf, distributionOf, joinResults, filterAssessments, buildPairs, summarizePairs, outcomeFor, expectedLearners,
  subjectComparison, classComparison, competencySummary, trendAnalysis, followUpList, learnerHistory,
  scaleKeyOf, groupPairs, MIN_SAMPLE_FOR_RANKING
} from '../www/core/sba/analytics.js';
import { buildLearnerSlip, resultsCsv, PROVENANCE_NOTE } from '../www/core/sba/slip.js';

const BANDS = [
  { code: 'BE', label: 'Below Expectation', minPercent: 0 },
  { code: 'AE', label: 'Approaching Expectation', minPercent: 21 },
  { code: 'ME', label: 'Meeting Expectation', minPercent: 41 },
  { code: 'EE', label: 'Exceeding Expectation', minPercent: 75 }
];

const ASSESSMENTS = [
  { id: 'A1', title: 'Math Test 1', code: 'MT1', subject: 'Mathematics', classLabel: '8 East', academicYear: '2026', term: 'Term 1', assessmentDate: '2026-03-10', scoringMethod: 'numeric', maxScore: 50, status: 'finalized', performanceLevels: BANDS },
  { id: 'A2', title: 'Math Test 2', code: 'MT2', subject: 'Mathematics', classLabel: '8 East', academicYear: '2026', term: 'Term 2', assessmentDate: '2026-05-10', scoringMethod: 'numeric', maxScore: 50, status: 'imported', performanceLevels: BANDS },
  { id: 'A3', title: 'English Test', code: 'EN1', subject: 'English', classLabel: '8 East', academicYear: '2026', term: 'Term 2', assessmentDate: '2026-05-12', scoringMethod: 'numeric', maxScore: 20, status: 'imported', performanceLevels: BANDS }
];

const STUDENTS = [
  { id: 'S1', knecNumber: '001', firstName: 'Amina', lastName: 'Wanjiku', class: '8 East' },
  { id: 'S2', knecNumber: '002', firstName: 'Brian', lastName: 'Otieno', class: '8 East' },
  { id: 'S3', knecNumber: '003', firstName: 'Cynthia', lastName: 'Achieng', class: '7 West' }
];

function result(assessmentId, studentId, state, extra = {}) {
  const assessment = ASSESSMENTS.find(item => item.id === assessmentId);
  return {
    id: `${assessmentId}::${studentId}::${extra.competencyKey || '_overall'}`,
    assessmentId,
    studentId,
    state,
    rawScore: extra.rawScore ?? null,
    maxScore: assessment.maxScore,
    percentage: extra.percentage ?? null,
    levelCode: extra.levelCode ?? null,
    levelLabel: extra.levelLabel ?? null,
    levelProvenance: extra.levelProvenance ?? null,
    competency: extra.competency || '',
    competencyKey: extra.competencyKey || '_overall',
    remarks: extra.remarks || '',
    reviewState: 'imported',
    sourceRow: 2,
    batchId: 'B1'
  };
}

const RESULTS = [
  result('A1', 'S1', 'assessed', { rawScore: 40, percentage: 80, levelCode: 'EE', levelLabel: 'Exceeding Expectation', levelProvenance: 'configured', remarks: 'Strong work' }),
  result('A1', 'S2', 'assessed', { rawScore: 15, percentage: 30, levelCode: 'AE', levelLabel: 'Approaching Expectation', levelProvenance: 'configured' }),
  result('A1', 'S3', 'absent'),
  result('A2', 'S1', 'assessed', { rawScore: 44, percentage: 88, levelCode: 'EE', levelLabel: 'Exceeding Expectation', levelProvenance: 'configured' }),
  result('A2', 'S2', 'missing'),
  result('A3', 'S1', 'assessed', { rawScore: 0, percentage: 0, levelCode: 'BE', levelLabel: 'Below Expectation', levelProvenance: 'configured' })
];

function fullRows() {
  return joinResults({ assessments: ASSESSMENTS, students: STUDENTS, results: RESULTS });
}

describe('core/sba/analytics.js — statistics', () => {
  test('mean, median, minimum and maximum of an odd count', () => {
    const stats = statsOf([10, 30, 20]);
    assert.equal(stats.mean, 20);
    assert.equal(stats.median, 20);
    assert.equal(stats.min, 10);
    assert.equal(stats.max, 30);
    assert.equal(stats.n, 3);
  });

  test('median of an even count is the mean of the two middle values', () => {
    assert.equal(statsOf([10, 20, 30, 40]).median, 25);
  });

  test('an empty set gives null statistics, not zero', () => {
    assert.deepEqual(statsOf([]), { n: 0, mean: null, median: null, min: null, max: null });
  });

  test('a zero is a real value in the statistics', () => {
    const stats = statsOf([0, 100]);
    assert.equal(stats.min, 0);
    assert.equal(stats.mean, 50);
  });

  test('distribution bands put 9.9 in 0-9, 10 in 10-19, and both 99.9 and 100 in 90-100', () => {
    const bins = distributionOf([9.9, 10, 99.9, 100]);
    const byLabel = Object.fromEntries(bins.map(bin => [bin.label, bin.count]));
    assert.equal(byLabel['0-9'], 1);
    assert.equal(byLabel['10-19'], 1);
    assert.equal(byLabel['90-100'], 2);
  });
});

describe('core/sba/analytics.js — pairs, missing results and completion', () => {
  test('a learner with no record is counted as missing and never as zero', () => {
    const rows = fullRows();
    const pairs = buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows });
    const missingPair = pairs.find(pair => pair.assessmentId === 'A2' && pair.studentId === 'S2');
    assert.equal(missingPair.state, 'missing');
    assert.equal(missingPair.hasRecord, true);
    const noRecord = pairs.find(pair => pair.assessmentId === 'A3' && pair.studentId === 'S2');
    assert.equal(noRecord.state, 'missing');
    assert.equal(noRecord.hasRecord, false);
  });

  test('only learners in the assessment class are expected', () => {
    const expected = expectedLearners(ASSESSMENTS[0], STUDENTS).map(student => student.id);
    assert.deepEqual(expected, ['S1', 'S2']);
  });

  test('the mean excludes absent and missing results, so it is not dragged down by zeros', () => {
    const pairs = buildPairs({ assessments: [ASSESSMENTS[0]], students: STUDENTS, rows: fullRows() });
    const summary = summarizePairs(pairs);
    assert.equal(summary.expected, 2);
    assert.equal(summary.assessed, 2);
    assert.equal(summary.percentStats.n, 2);
    assert.equal(summary.percentStats.mean, 55);
  });

  test('completion is assessed divided by expected, and missing learners lower it', () => {
    const pairs = buildPairs({ assessments: [ASSESSMENTS[1]], students: STUDENTS, rows: fullRows() });
    const summary = summarizePairs(pairs);
    assert.equal(summary.expected, 2);
    assert.equal(summary.assessed, 1);
    assert.equal(summary.missing, 1);
    assert.equal(summary.completionRate, 0.5);
  });

  test('an empty class gives a null completion rate and empty statistics, not a division error', () => {
    const pairs = buildPairs({ assessments: [{ ...ASSESSMENTS[0], classLabel: '9 Nowhere' }], students: STUDENTS, rows: fullRows() });
    const summary = summarizePairs(pairs);
    assert.equal(summary.expected, 0);
    assert.equal(summary.completionRate, null);
    assert.equal(summary.percentStats.mean, null);
  });

  test('absent, exempt and not-assessed results are counted separately', () => {
    const rows = joinResults({
      assessments: ASSESSMENTS,
      students: STUDENTS,
      results: [result('A1', 'S1', 'exempt'), result('A1', 'S2', 'assessed', { rawScore: 15, percentage: 30 })]
    });
    const summary = summarizePairs(buildPairs({ assessments: [ASSESSMENTS[0]], students: STUDENTS, rows }));
    assert.equal(summary.exempt, 1);
    assert.equal(summary.assessed, 1);
    assert.equal(summary.missing, 0);
  });

  test('a result whose learner is not in the list is left out of the join', () => {
    const rows = joinResults({ assessments: ASSESSMENTS, students: [STUDENTS[0]], results: RESULTS });
    assert.ok(rows.every(row => row.studentId === 'S1'));
  });

  test('the overall result wins over a competency row for the same learner and assessment', () => {
    const picked = outcomeFor([
      { competencyKey: 'number', state: 'assessed', percentage: 10 },
      { competencyKey: '_overall', state: 'assessed', percentage: 90 }
    ]);
    assert.equal(picked.percentage, 90);
    assert.equal(outcomeFor([]), null);
  });

  test('the level distribution counts assessed results only, grouped by their level label', () => {
    const summary = summarizePairs(buildPairs({ assessments: [ASSESSMENTS[0]], students: STUDENTS, rows: fullRows() }));
    assert.deepEqual(summary.levelCounts, { 'Exceeding Expectation': 1, 'Approaching Expectation': 1 });
  });


  test('joined rows and learner pairs preserve the assessment source for analysis', () => {
    const assessments = [
      { ...ASSESSMENTS[0], sourceKind: 'knec_import' },
      { ...ASSESSMENTS[1], sourceKind: 'school_recorded' }
    ];
    const rows = joinResults({
      assessments,
      students: STUDENTS,
      results: [
        result('A1', 'S1', 'assessed', { rawScore: 40, percentage: 80 }),
        { ...result('A2', 'S1', 'assessed', { rawScore: 44, percentage: 88 }), sourceKind: 'school_recorded' }
      ]
    });
    assert.equal(rows.find(row => row.assessmentId === 'A1').sourceKind, 'knec_import');
    assert.equal(rows.find(row => row.assessmentId === 'A2').sourceKind, 'school_recorded');
    const correctedResult = { ...result('A1', 'S1', 'assessed', { rawScore: 39 }), sourceKind: 'knec_import', originalKnec: { rawScore: 40 }, localCorrection: { reason: 'Clerical correction' }, revision: 2 };
    const correctedRows = joinResults({ assessments: [{ ...ASSESSMENTS[0], sourceKind: 'knec_import' }], students: [STUDENTS[0]], results: [correctedResult] });
    assert.equal(correctedRows[0].originalKnec.rawScore, 40);
    assert.equal(correctedRows[0].localCorrection.reason, 'Clerical correction');
    assert.equal(correctedRows[0].revision, 2);
    const pairs = buildPairs({ assessments, students: [STUDENTS[0]], rows });
    assert.deepEqual(pairs.map(pair => pair.sourceKind), ['knec_import', 'school_recorded']);
    const grouped = groupPairs(pairs, pair => pair.sourceKind);
    assert.deepEqual(grouped.map(item => [item.key, item.expected, item.assessed]), [
      ['knec_import', 1, 1], ['school_recorded', 1, 1]
    ]);
  });

  test('source filters keep official KNEC imports separate from school-recorded assessments', () => {
    const assessments = [
      { ...ASSESSMENTS[0], sourceKind: 'knec_import' },
      { ...ASSESSMENTS[1], sourceKind: 'school_recorded' },
      { ...ASSESSMENTS[2] }
    ];
    assert.deepEqual(filterAssessments(assessments, { sourceKind: 'knec_import' }).map(item => item.id), ['A1', 'A3']);
    assert.deepEqual(filterAssessments(assessments, { sourceKind: 'school_recorded' }).map(item => item.id), ['A2']);
  });

  test('the scale key separates numeric scales by maximum score and treats levels-only apart', () => {
    assert.equal(scaleKeyOf(ASSESSMENTS[0]), 'numeric|50');
    assert.equal(scaleKeyOf(ASSESSMENTS[2]), 'numeric|20');
    assert.equal(scaleKeyOf({ scoringMethod: 'levels', maxScore: null }), 'levels');
  });
});

describe('core/sba/analytics.js — comparisons, trends and follow-up', () => {
  test('subject and class comparisons use the same pair definition as the overview', () => {
    const pairs = buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows: fullRows() });
    const subjects = subjectComparison(pairs);
    assert.deepEqual(subjects.map(item => item.key), ['English', 'Mathematics']);
    const classes = classComparison(pairs);
    assert.deepEqual(classes.map(item => item.key), ['8 East']);
    assert.ok(classes[0].expected > 0);
  });

  test('trends compare only assessments on the same scale, and list the others separately', () => {
    const pairs = buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows: fullRows() });
    const trends = trendAnalysis(ASSESSMENTS, pairs);
    assert.equal(trends.comparable.length, 1);
    assert.equal(trends.comparable[0].scaleKey, 'numeric|50');
    assert.deepEqual(trends.comparable[0].points.map(point => point.title), ['Math Test 1', 'Math Test 2']);
    assert.equal(trends.notComparable.length, 1);
    assert.equal(trends.notComparable[0].scaleKey, 'numeric|20');
  });

  test('a trend point shows the completion of its assessment, not an average that hides missing learners', () => {
    const pairs = buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows: fullRows() });
    const trends = trendAnalysis(ASSESSMENTS, pairs);
    const second = trends.comparable[0].points[1];
    assert.equal(second.expected, 2);
    assert.equal(second.assessed, 1);
    assert.equal(second.completionRate, 0.5);
  });

  test('follow-up lists a learner with an incomplete result and a learner in the lowest band, but not a fully assessed learner with no concern', () => {
    const pairs = buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows: fullRows() });
    const list = followUpList(pairs);
    const names = list.map(item => item.knecNumber);
    assert.ok(names.includes('002'), 'Brian has a missing result');
    assert.ok(names.includes('001'), 'Amina has a result in the lowest band (zero in English)');
    const amina = list.find(item => item.knecNumber === '001');
    assert.equal(amina.lowestBand, 1);
    assert.ok(amina.reasons.some(reason => /lowest configured band/.test(reason)));
  });

  test('a learner whose results are all assessed above the lowest band is not on the follow-up list', () => {
    const rows = joinResults({
      assessments: [ASSESSMENTS[1]],
      students: [STUDENTS[0]],
      results: [result('A2', 'S1', 'assessed', { rawScore: 44, percentage: 88, levelCode: 'EE', levelLabel: 'Exceeding Expectation', levelProvenance: 'configured' })]
    });
    const list = followUpList(buildPairs({ assessments: [ASSESSMENTS[1]], students: [STUDENTS[0]], rows }));
    assert.equal(list.length, 0);
  });

  test('a learner is not ranked against others: follow-up is a list of prompts, not an order', () => {
    const list = followUpList(buildPairs({ assessments: ASSESSMENTS, students: STUDENTS, rows: fullRows() }));
    assert.deepEqual(list.map(item => item.learnerName), [...list.map(item => item.learnerName)].sort((a, b) => a.localeCompare(b)));
  });
});

describe('core/sba/analytics.js — competencies', () => {
  function competencyRows(competency, count, percentage) {
    return Array.from({ length: count }, (_, index) => ({
      competency,
      competencyKey: competency.toLowerCase(),
      state: 'assessed',
      percentage: percentage + index * 0,
      levelLabel: 'Meets',
      studentId: `c${index}`
    }));
  }

  test('a competency with fewer results than the minimum sample is not ranked', () => {
    const rows = competencyRows('Number sense', MIN_SAMPLE_FOR_RANKING - 1, 60);
    const summary = competencySummary(rows);
    assert.equal(summary.strengths.length, 0);
    assert.deepEqual(summary.insufficientData, ['Number sense']);
  });

  test('strengths and gaps are the highest and lowest mean, using enough results', () => {
    const rows = [
      ...competencyRows('Number sense', MIN_SAMPLE_FOR_RANKING, 80),
      ...competencyRows('Measurement', MIN_SAMPLE_FOR_RANKING, 40),
      ...competencyRows('Geometry', MIN_SAMPLE_FOR_RANKING, 60)
    ];
    const summary = competencySummary(rows);
    assert.equal(summary.strengths[0].competency, 'Number sense');
    assert.equal(summary.gaps[0].competency, 'Measurement');
    assert.equal(summary.competencies.length, 3);
  });

  test('overall rows are not counted as competencies', () => {
    const summary = competencySummary([{ competencyKey: '_overall', competency: '', state: 'assessed', percentage: 50 }]);
    assert.equal(summary.competencies.length, 0);
  });

  test('a competency with no numeric percentage is still counted by its level', () => {
    const summary = competencySummary(competencyRows('Reading', 2, 70).map(row => ({ ...row, percentage: null })));
    assert.equal(summary.competencies[0].assessed, 2);
    assert.equal(summary.competencies[0].levelCounts.Meets, 2);
  });
});

describe('core/sba/analytics.js — learner history', () => {
  test('progress is reported only between results on the same scale', () => {
    const history = learnerHistory(fullRows(), 'S1');
    const maths = history.progress.find(item => item.subject === 'Mathematics');
    assert.equal(maths.from, 80);
    assert.equal(maths.to, 88);
    assert.equal(maths.change, 8);
    assert.equal(history.progress.some(item => item.subject === 'English'), false);
  });

  test('incomplete results appear in the history instead of being hidden', () => {
    const history = learnerHistory(fullRows(), 'S2');
    assert.ok(history.incomplete.some(row => row.state === 'missing' && row.assessmentTitle === 'Math Test 2'));
  });

  test('a learner history contains only that learner', () => {
    const history = learnerHistory(fullRows(), 'S2');
    assert.ok(history.results.every(row => row.studentId === 'S2'));
  });
});

describe('core/sba/slip.js — results slips and exports', () => {
  const SCHOOL = { name: 'Nairobi Primary', address: 'P.O. Box 1, Nairobi' };
  const GENERATED = '2026-10-25T10:00:00.000Z';

  test('a slip holds one learner and filters out every other learner even if rows are passed in', () => {
    const slip = buildLearnerSlip({
      school: SCHOOL,
      learner: STUDENTS[0],
      academicYear: '2026',
      term: 'Term 2',
      assessments: ASSESSMENTS,
      rows: fullRows(),
      generatedAt: GENERATED
    });
    const text = JSON.stringify(slip);
    assert.ok(text.includes('Amina Wanjiku'));
    assert.ok(!text.includes('Brian Otieno'));
    assert.ok(!text.includes('Cynthia Achieng'));
  });

  test('a slip lists an assessment with no record as missing, and a recorded missing result with its state', () => {
    const slip = buildLearnerSlip({
      school: SCHOOL,
      learner: STUDENTS[1],
      academicYear: '2026',
      term: 'Term 2',
      assessments: ASSESSMENTS,
      rows: fullRows(),
      generatedAt: GENERATED
    });
    assert.ok(slip.missing.some(item => item.assessmentTitle === 'English Test'));
    const maths = slip.subjects.find(item => item.subject === 'Mathematics');
    assert.equal(maths.entries.find(entry => entry.assessmentTitle === 'Math Test 2').stateLabel, 'Missing (no result recorded)');
    const english = slip.subjects.find(item => item.subject === 'English');
    assert.equal(english, undefined);
  });

  test('a learner slip separates school-recorded evidence from official KNEC imports', () => {
    const assessments = [
      { ...ASSESSMENTS[0], sourceKind: 'knec_import' },
      { ...ASSESSMENTS[1], term: 'Term 1', sourceKind: 'school_recorded' }
    ];
    const rows = joinResults({
      assessments,
      students: [STUDENTS[0]],
      results: [
        { ...result('A1', 'S1', 'assessed', { rawScore: 40, percentage: 80 }), sourceKind: 'knec_import' },
        { ...result('A2', 'S1', 'assessed', { rawScore: 44, percentage: 88 }), sourceKind: 'school_recorded' }
      ]
    });
    const slip = buildLearnerSlip({
      school: SCHOOL, learner: STUDENTS[0], academicYear: '2026', term: 'Term 1',
      assessments, rows, generatedAt: GENERATED
    });
    const entries = slip.subjects.flatMap(subject => subject.entries);
    assert.equal(entries.find(item => item.assessmentTitle === 'Math Test 1').sourceLabel, 'Official KNEC import (KNEC-released result)');
    assert.equal(entries.find(item => item.assessmentTitle === 'Math Test 2').sourceLabel, 'School-recorded evidence (not KNEC-issued)');
    assert.equal(slip.sourceSummary.schoolRecordedAssessments, 1);
    assert.equal(slip.sourceSummary.officialKnecAssessments, 1);
    assert.match(slip.provenanceNote, /not official KNEC results/);
  });

  test('a corrected KNEC value and its original release are both present on learner slips', () => {
    const assessments = [{ ...ASSESSMENTS[0], sourceKind: 'knec_import' }];
    const rows = joinResults({
      assessments, students: [STUDENTS[0]],
      results: [{ ...result('A1', 'S1', 'assessed', { rawScore: 39 }), sourceKind: 'knec_import',
        originalKnec: { state: 'assessed', rawScore: 40, rawScoreText: '40', rawStatusText: 'Marked', maxScore: 50, percentage: 80, levelCode: 'ME', levelLabel: 'Meeting Expectation', levelProvenance: 'official', rawLevelText: 'Meeting Expectation', sourceRow: 12, batchId: 'B1', importedAt: GENERATED },
        localCorrection: { correctedAt: GENERATED, reason: 'Clerical correction' } }]
    });
    const slip = buildLearnerSlip({ school: SCHOOL, learner: STUDENTS[0], academicYear: '2026', term: 'Term 1', assessments, rows, generatedAt: GENERATED });
    const entry = slip.subjects[0].entries[0];
    assert.equal(entry.rawScore, 39);
    assert.equal(entry.originalKnec.state, 'assessed');
    assert.equal(entry.originalKnec.rawScore, 40);
    assert.equal(entry.originalKnec.rawScoreText, '40');
    assert.equal(entry.originalKnec.rawStatusText, 'Marked');
    assert.equal(entry.originalKnec.maxScore, 50);
    assert.equal(entry.originalKnec.percentage, 80);
    assert.equal(entry.originalKnec.levelCode, 'ME');
    assert.equal(entry.originalKnec.levelProvenance, 'official');
    assert.equal(entry.originalKnec.rawLevelText, 'Meeting Expectation');
    assert.equal(entry.originalKnec.sourceRow, 12);
    assert.equal(entry.originalKnec.batchId, 'B1');
    assert.equal(entry.originalKnec.importedAt, GENERATED);
    assert.match(entry.sourceLabel, /not KNEC-amended/);
  });

  test('each level on a slip says where it came from, and percentages are labelled as derived', () => {
    const slip = buildLearnerSlip({
      school: SCHOOL,
      learner: STUDENTS[0],
      academicYear: '2026',
      term: 'Term 2',
      assessments: ASSESSMENTS,
      rows: fullRows(),
      generatedAt: GENERATED
    });
    const maths = slip.subjects.find(item => item.subject === 'Mathematics');
    assert.ok(maths.entries.every(entry => entry.levelSource === 'school band' || entry.levelSource === null));
    assert.equal(slip.provenanceNote, PROVENANCE_NOTE);
    assert.match(PROVENANCE_NOTE, /Missing results are not zero/);
  });

  test('a slip carries teacher comments, the sign-off names, and a report identifier', () => {
    const slip = buildLearnerSlip({
      school: SCHOOL,
      learner: STUDENTS[0],
      academicYear: '2026',
      term: 'Term 2',
      assessments: ASSESSMENTS,
      rows: fullRows(),
      generatedAt: GENERATED,
      signOff: { classTeacher: 'Grace Njeri' }
    });
    assert.deepEqual(slip.comments, []);
    assert.equal(slip.signOff.classTeacher, 'Grace Njeri');
    assert.equal(slip.signOff.principal, '');
    assert.match(slip.reportId, /^SBA-2026-TERM2-001-/);
  });

  test('the teacher comment from a term result appears on that learner\'s slip', () => {
    const slip = buildLearnerSlip({
      school: SCHOOL,
      learner: STUDENTS[0],
      academicYear: '2026',
      term: 'Term 1',
      assessments: ASSESSMENTS,
      rows: fullRows(),
      generatedAt: GENERATED
    });
    assert.deepEqual(slip.comments, ['Strong work']);
  });

  test('a slip needs a learner', () => {
    assert.throws(() => buildLearnerSlip({ school: SCHOOL, learner: null, assessments: [], rows: [], generatedAt: GENERATED }), /one learner/);
  });

  test('the results CSV labels school-recorded evidence and official KNEC imports separately', () => {
    const assessments = [
      { ...ASSESSMENTS[0], sourceKind: 'knec_import' },
      { ...ASSESSMENTS[1], sourceKind: 'school_recorded' }
    ];
    const rows = joinResults({
      assessments,
      students: [STUDENTS[0]],
      results: [
        { ...result('A1', 'S1', 'assessed', { rawScore: 40, percentage: 80 }), sourceKind: 'knec_import' },
        { ...result('A2', 'S1', 'assessed', { rawScore: 44, percentage: 88 }), sourceKind: 'school_recorded' }
      ]
    });
    const csv = resultsCsv(rows);
    assert.match(csv, /Assessment source/);
    assert.match(csv, /School-recorded/);
    assert.match(csv, /KNEC import/);
    const corrected = joinResults({
      assessments: [{ ...ASSESSMENTS[0], sourceKind: 'knec_import' }],
      students: [STUDENTS[0]],
      results: [{ ...result('A1', 'S1', 'assessed', { rawScore: 39 }), sourceKind: 'knec_import',
        originalKnec: { state: 'assessed', rawScore: 40, rawScoreText: '40', rawStatusText: 'Marked', maxScore: 50, percentage: 80, levelCode: 'ME', levelLabel: 'Meeting Expectation', levelProvenance: 'official', rawLevelText: 'Meeting Expectation', sourceRow: 12, batchId: 'B1', importedAt: GENERATED },
        localCorrection: { reason: 'Clerical correction' } }]
    });
    const correctedCsv = resultsCsv(corrected);
    assert.match(correctedCsv, /Original KNEC raw score/);
    assert.match(correctedCsv, /Original KNEC raw status text/);
    assert.match(correctedCsv, /Original KNEC level code/);
    assert.match(correctedCsv, /Derived percentage at original import/);
    assert.match(correctedCsv, /Marked/);
    assert.match(correctedCsv, /40/);
    assert.match(correctedCsv, /ME/);
    assert.match(correctedCsv, /Meeting Expectation/);
    assert.match(correctedCsv, /B1/);
    assert.match(correctedCsv, /not KNEC-amended/);
  });

  test('missing assessments retain their exact source identity on a learner slip', () => {
    const assessments = [
      { ...ASSESSMENTS[0], sourceKind: 'school_recorded' }
    ];
    const slip = buildLearnerSlip({
      school: SCHOOL, learner: STUDENTS[0], academicYear: '2026', term: 'Term 1',
      assessments, rows: [], generatedAt: GENERATED
    });
    assert.equal(slip.missing.length, 1);
    assert.equal(slip.missing[0].assessmentId, 'A1');
    assert.equal(slip.missing[0].sourceKind, 'school_recorded');
    assert.equal(slip.missing[0].sourceLabel, 'School-recorded evidence (not KNEC-issued)');
  });

  test('the results CSV neutralises formulas in untrusted remarks and keeps the raw state wording', () => {
    const rows = joinResults({
      assessments: ASSESSMENTS,
      students: STUDENTS,
      results: [result('A1', 'S1', 'assessed', { rawScore: 40, percentage: 80, levelLabel: 'Exceeding Expectation', levelProvenance: 'configured', remarks: '=1+1' })]
    });
    const csv = resultsCsv(rows);
    assert.match(csv, /'=1\+1/);
    assert.match(csv, /Result state/);
    assert.match(csv, /Assessed/);
  });
});
