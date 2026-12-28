import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCombinedAssessmentRows } from '../www/modules/reports.js';

test('report card combines school examination and finalized KNEC SBA rows without merging grading scales', () => {
  const rows = buildCombinedAssessmentRows([
    { subject: 'Mathematics', score: 78, remarks: 'Good', recordedAt: '2026-10-10T10:00:00Z' },
    { subject: 'English', score: 65, remarks: '', recordedAt: '2026-10-11T10:00:00Z' }
  ], [
    { reviewState: 'finalized', assessmentTitle: 'KNEC Mathematics SBA', subject: 'Mathematics', state: 'assessed', rawScore: 18, maxScore: 20, percentage: 90, levelLabel: 'EE1', remarks: 'Excellent', assessmentDate: '2026-10-12' },
    { reviewState: 'pending', assessmentTitle: 'Unapproved SBA', subject: 'Science', state: 'assessed', rawScore: 10, maxScore: 20 },
    { reviewState: 'finalized', assessmentTitle: 'KNEC English SBA', subject: 'English', state: 'missing', levelLabel: '', assessmentDate: '2026-10-13' }
  ]);

  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(row => row.type), [
    'School Examination', 'School Examination', 'KNEC SBA', 'KNEC SBA'
  ]);
  assert.equal(rows[0].score, '78/100');
  assert.equal(rows[2].score, '18 / 20 (90%)');
  assert.equal(rows[2].grade, 'EE1');
  assert.equal(rows[3].score, 'Missing');
  assert.ok(!rows.some(row => row.assessment === 'Unapproved SBA'));
});

test('report card uses the latest ordinary school examination mark per subject', () => {
  const rows = buildCombinedAssessmentRows([
    { subject: 'Mathematics', score: 52, recordedAt: '2026-09-01' },
    { subject: 'Mathematics', score: 81, recordedAt: '2026-10-01' }
  ], []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].score, '81/100');
});
