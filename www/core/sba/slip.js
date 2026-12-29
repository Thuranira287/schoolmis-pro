import { toCsv } from '../csv.js';
import { stateLabel } from './interpretation.js';

const normalizeClassLabel = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

function learnerClassLabels(learner) {
  const stream = String(learner.class || learner.stream || '').trim();
  const grade = learner.grade == null ? '' : String(learner.grade).trim();
  return new Set([
    stream,
    grade && stream ? `${grade} ${stream}` : '',
    grade && stream ? `Grade ${grade} - ${stream}` : '',
    grade && stream ? `Grade ${grade} ${stream}` : ''
  ].filter(Boolean).map(normalizeClassLabel));
}

export const PROVENANCE_NOTE = 'Official KNEC-imported results preserve the values and levels supplied in the KNEC export; local school bands are not applied to them. School-recorded results are independent school evidence and are not official KNEC results. Percentages are derived from raw scores and maximum scores. Missing results are not zero.';

const LEVEL_SOURCE_TEXT = {
  imported: 'from the export',
  configured: 'school band',
  official: 'official source',
  school_recorded: 'school-recorded evidence'
};

function reportIdFor(learnerKey, academicYear, term, generatedAt) {
  const stamp = generatedAt.replace(/[-:.TZ]/g, '').slice(0, 14);
  const cleanTerm = String(term || 'term').replace(/\s+/g, '').toUpperCase();
  return `SBA-${academicYear || 'YEAR'}-${cleanTerm}-${learnerKey}-${stamp}`;
}

export function buildLearnerSlip({ school, learner, academicYear, term, assessments, rows, generatedAt, signOff = {} }) {
  if (!learner) throw new Error('A results slip needs one learner.');
  const ownRows = rows.filter(row => row.studentId === learner.id);
  const learnerLabels = learnerClassLabels(learner);
  const inTerm = assessments.filter(item =>
    (!academicYear || item.academicYear === academicYear) &&
    (!term || item.term === term) &&
    (!item.classLabel || learnerLabels.has(normalizeClassLabel(item.classLabel)))
  );
  const assessmentIds = new Set(inTerm.map(item => item.id));
  const termRows = ownRows.filter(row => assessmentIds.has(row.assessmentId));

  const bySubject = new Map();
  for (const row of termRows) {
    if (row.competencyKey !== '_overall') continue;
    if (!bySubject.has(row.subject)) bySubject.set(row.subject, []);
    bySubject.get(row.subject).push({
      assessmentTitle: row.assessmentTitle,
      sourceKind: row.sourceKind || 'knec_import',
      sourceLabel: row.sourceKind === 'school_recorded'
        ? 'School-recorded evidence (not KNEC-issued)'
        : row.localCorrection
          ? 'Official KNEC import — locally corrected by school (not KNEC-amended)'
          : row.sourceKind === 'knec_import' ? 'Official KNEC import (KNEC-released result)' : 'Unverified legacy source',
      localCorrection: row.localCorrection ? { correctedAt: row.localCorrection.correctedAt, reason: row.localCorrection.reason } : null,
      originalKnec: row.originalKnec || (row.sourceKind === 'knec_import' ? {
        state: row.state, rawScore: row.rawScore ?? null, rawScoreText: row.rawScoreText ?? '',
        maxScore: row.maxScore ?? null, percentage: row.percentage ?? null,
        levelCode: row.levelCode ?? null, levelLabel: row.levelLabel ?? null,
        levelProvenance: row.levelProvenance ?? null, rawLevelText: row.rawLevelText ?? '',
        sourceRow: row.sourceRow ?? null, batchId: row.batchId ?? null
      } : null),
      date: row.assessmentDate,
      state: row.state,
      stateLabel: stateLabel(row.state),
      rawScore: row.rawScore,
      maxScore: row.maxScore,
      percentage: row.percentage === null ? null : Math.round(row.percentage * 10) / 10,
      levelLabel: row.levelLabel,
      levelSource: row.levelProvenance ? (LEVEL_SOURCE_TEXT[row.levelProvenance] || row.levelProvenance) : null,
      remarks: row.remarks
    });
  }

  const recordedAssessmentIds = new Set(termRows.map(row => row.assessmentId));
  const competencyRows = termRows.filter(row => row.competencyKey !== '_overall');
  const sourceCounts = termRows.reduce((counts, row) => {
    const source = row.sourceKind || 'knec_import';
    counts[source] = (counts[source] || 0) + 1;
    return counts;
  }, {});
  const missing = inTerm
    .filter(item => !recordedAssessmentIds.has(item.id))
    .map(item => ({ assessmentId: item.id, assessmentTitle: item.title, subject: item.subject, sourceKind: item.sourceKind || 'knec_import', sourceLabel: (item.sourceKind || 'knec_import') === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : 'Official KNEC import (KNEC-released result)', stateLabel: stateLabel('missing') }));

  const competencyObservations = new Map();
  for (const row of competencyRows) {
    if (!competencyObservations.has(row.subject)) competencyObservations.set(row.subject, []);
    competencyObservations.get(row.subject).push({
      competency: row.competency || row.competencyKey,
      observation: row.state === 'assessed' ? (row.levelLabel || 'Assessed') : stateLabel(row.state)
    });
  }

  const comments = [...new Set(termRows.map(row => row.remarks).filter(Boolean))];

  return {
    reportId: reportIdFor(learner.knecNumber || learner.id, academicYear, term, generatedAt),
    generatedAt,
    school: { name: school?.name || 'School', address: school?.address || '' },
    academicYear: academicYear || '',
    term: term || '',
    learner: { knecNumber: learner.knecNumber || '', name: `${learner.firstName} ${learner.lastName}`, class: learner.class },
    subjects: [...bySubject.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([subject, entries]) => ({
        subject,
        entries: entries.sort((a, b) => a.assessmentTitle.localeCompare(b.assessmentTitle)),
        competencies: competencyObservations.get(subject) || []
      })),
    missing,
    sourceSummary: {
      schoolRecordedRows: sourceCounts.school_recorded || 0,
      officialKnecImportRows: sourceCounts.knec_import || 0,
      schoolRecordedAssessments: inTerm.filter(item => (item.sourceKind || 'knec_import') === 'school_recorded').length,
      officialKnecAssessments: inTerm.filter(item => (item.sourceKind || 'knec_import') === 'knec_import').length
    },
    comments,
    signOff: {
      classTeacher: signOff.classTeacher || '',
      principal: signOff.principal || ''
    },
    provenanceNote: PROVENANCE_NOTE
  };
}

export function resultsCsv(rows) {
  const assessmentStatusText = {
    draft: 'Draft',
    imported: 'Imported — pending review',
    recorded: 'School-recorded — pending review',
    reviewed: 'Reviewed — pending finalization',
    finalized: 'Finalized'
  };
  const resultStatusText = {
    imported: 'Imported — pending review',
    recorded: 'School-recorded — pending review',
    reviewed: 'Reviewed — pending finalization',
    finalized: 'Finalized'
  };
  const header = [
    'Academic year', 'Term', 'Assessment code', 'Assessment', 'Assessment status', 'Result review status',
    'Subject', 'Class', 'KNEC assessment number', 'Learner name', 'Competency', 'Result state', 'Raw score',
    'Maximum score', 'Percentage', 'Performance level', 'Level source', 'Assessment source',
    'Original KNEC result state', 'Original KNEC raw score', 'Original KNEC raw score text', 'Original KNEC raw status text',
    'Original maximum score', 'Derived percentage at original import', 'Original KNEC level code',
    'Original KNEC level label', 'Original KNEC raw level text', 'Original KNEC level source',
    'Original KNEC source row', 'Original KNEC import batch', 'Original KNEC imported at',
    'Local correction', 'Correction reason', 'Remarks', 'Source row', 'Import batch'
  ];
  const body = rows.map(row => [
    row.academicYear, row.term, row.assessmentCode, row.assessmentTitle,
    assessmentStatusText[row.assessmentStatus] || row.assessmentStatus || 'Unknown',
    resultStatusText[row.reviewState] || row.reviewState || 'Unknown',
    row.subject, row.classLabel, row.knecNumber, row.learnerName, row.competency, stateLabel(row.state),
    row.state === 'assessed' ? row.rawScore : '',
    row.maxScore ?? '',
    row.percentage === null ? '' : Math.round(row.percentage * 10) / 10,
    row.levelLabel || '',
    row.levelProvenance ? (LEVEL_SOURCE_TEXT[row.levelProvenance] || row.levelProvenance) : '',
    row.sourceKind === 'school_recorded'
      ? 'School-recorded evidence (not KNEC-issued)'
      : row.localCorrection ? 'KNEC import — locally corrected by school (not KNEC-amended)'
        : row.sourceKind === 'knec_import' ? 'Official KNEC import (KNEC-released result)' : 'Unverified legacy source',
    row.originalKnec?.state ? stateLabel(row.originalKnec.state) : '',
    row.originalKnec?.rawScore ?? '',
    row.originalKnec?.rawScoreText ?? '',
    row.originalKnec?.rawStatusText ?? '',
    row.originalKnec?.maxScore ?? '',
    row.originalKnec?.percentage == null ? '' : Math.round(row.originalKnec.percentage * 10) / 10,
    row.originalKnec?.levelCode ?? '',
    row.originalKnec?.levelLabel ?? '',
    row.originalKnec?.rawLevelText ?? '',
    row.originalKnec?.levelProvenance ? (LEVEL_SOURCE_TEXT[row.originalKnec.levelProvenance] || row.originalKnec.levelProvenance) : '',
    row.originalKnec?.sourceRow ?? '',
    row.originalKnec?.batchId ?? '',
    row.originalKnec?.importedAt ?? '',
    row.localCorrection ? 'School correction; not KNEC-amended' : '',
    row.localCorrection?.reason || '', row.remarks, row.sourceRow ?? '', row.batchId || ''
  ]);
  return toCsv([header, ...body]);
}
